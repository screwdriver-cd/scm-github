/* eslint no-underscore-dangle: ["error", { "allowAfterThis": true }] */

'use strict';

const Breaker = require('circuit-fuses').breaker;
const { Octokit } = require('@octokit/rest');
const { verify } = require('@octokit/webhooks-methods');
const hoek = require('@hapi/hoek');
const Path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const joi = require('joi');
const keygen = require('ssh-keygen');
const schema = require('screwdriver-data-schema');
const ScmGithubGraphQL = require('screwdriver-scm-github-graphql');

const CHECKOUT_URL_REGEX = schema.config.regex.CHECKOUT_URL;
const PR_COMMENTS_REGEX = /^.+pipelines\/(\d+)\/builds.+ ([\w-:]+)$/;
const PR_COMMENTS_KEYWORD_REGEX = /^__(.*)__.*$/;
const Scm = require('screwdriver-scm-base');
const logger = require('screwdriver-logger');
const { cacheBy, getRequestCacheStorage } = require('./requestCache');
const { withTokenLimit } = require('./tokenLimiter');
const DEFAULT_AUTHOR = {
    avatar: 'https://cd.screwdriver.cd/assets/unknown_user.png',
    name: 'n/a',
    username: 'n/a',
    url: 'https://cd.screwdriver.cd/'
};
const MATCH_COMPONENT_ROOTDIR_NAME = 5;
const MATCH_COMPONENT_BRANCH_NAME = 4;
const MATCH_COMPONENT_REPO_NAME = 3;
const MATCH_COMPONENT_USER_NAME = 2;
const MATCH_COMPONENT_HOST_NAME = 1;
const WEBHOOK_PAGE_SIZE = 30;
const BRANCH_PAGE_SIZE = 100;
const PR_FILES_PAGE_SIZE = 100;
const OPENED_PRS_PAGE_SIZE = 100;
const MAX_OPENED_PRS_PAGES = 50;
const MAX_BREAKER_TIMEOUT_MULTIPLIER = 10;
const POLLING_INTERVAL = 0.2;
const POLLING_MAX_ATTEMPT = 10;
const STATE_MAP = {
    SUCCESS: 'success',
    PENDING: 'pending',
    FAILURE: 'failure'
};
const DESCRIPTION_MAP = {
    SUCCESS: 'Everything looks good!',
    FAILURE: 'Did not work as expected.',
    PENDING: 'Parked it as Pending...'
};
const PERMITTED_RELEASE_EVENT = ['published'];

// Narrow allow-list schemas covering only the webhook payload fields this plugin
// actually dereaches downstream (index.js _parseHook). Not a mirror of GitHub's
// full webhook schema -- `.unknown(true)` everywhere so unmodeled fields GitHub
// adds later never require a schema update here. Every unknown(true) is deliberate:
// it only exempts fields this code never reads, not the fields validated below.
const HOOK_REPO_ID_SCHEMA = joi.object({ id: joi.number().required() }).unknown(true);
const HOOK_REPO_SCHEMA = joi.object({ ssh_url: joi.string().required() }).unknown(true);
const HOOK_SENDER_SCHEMA = joi.object({ login: joi.string().required() }).unknown(true);
const HOOK_REPO_DEFAULT_BRANCH_SCHEMA = joi.object({ default_branch: joi.string().required() }).unknown(true);
const BASE_HOOK_SCHEMA = joi
    .object({
        repository: HOOK_REPO_SCHEMA.required(),
        sender: HOOK_SENDER_SCHEMA.required()
    })
    .unknown(true);
const HOOK_EVENT_SCHEMAS = {
    pull_request: joi
        .object({
            action: joi.string().required(),
            pull_request: joi
                .object({
                    number: joi.number().integer().required(),
                    title: joi.string().allow('').required(),
                    merged: joi.boolean(),
                    base: joi
                        .object({ ref: joi.string().required(), repo: HOOK_REPO_ID_SCHEMA.required() })
                        .unknown(true)
                        .required(),
                    head: joi
                        .object({ sha: joi.string().required(), repo: HOOK_REPO_ID_SCHEMA.required() })
                        .unknown(true)
                        .required()
                })
                .unknown(true)
                .required()
        })
        .unknown(true),
    push: joi
        .object({
            ref: joi.string().required(),
            after: joi.string().required(),
            deleted: joi.boolean(),
            commits: joi
                .array()
                .items(
                    joi
                        .object({ author: joi.object({ name: joi.string().required() }).unknown(true).required() })
                        .unknown(true)
                ),
            head_commit: joi
                .object({
                    message: joi.string().allow(''),
                    added: joi.array().items(joi.string()),
                    modified: joi.array().items(joi.string()),
                    removed: joi.array().items(joi.string())
                })
                .unknown(true)
                .allow(null)
        })
        .unknown(true),
    release: joi
        .object({
            action: joi.string().required(),
            release: joi
                .object({
                    id: joi.any().required(),
                    tag_name: joi.string().required(),
                    name: joi.string().allow('', null),
                    author: joi.object({ login: joi.string() }).unknown(true)
                })
                .unknown(true)
                .required(),
            repository: HOOK_REPO_DEFAULT_BRANCH_SCHEMA.required()
        })
        .unknown(true),
    create: joi
        .object({
            ref_type: joi.string().required(),
            ref: joi.string().when('ref_type', { is: 'tag', then: joi.required() }),
            repository: HOOK_REPO_DEFAULT_BRANCH_SCHEMA.required()
        })
        .unknown(true)
};

const DEPLOY_KEY_GENERATOR_CONFIG = {
    DEPLOY_KEYS_FORMAT: 'PEM',
    DEPLOY_KEYS_PASSWORD: '',
    DEPLOY_KEY_TITLE: 'sd@screwdriver.cd'
};
const DEFAULT_BRANCH = 'main';
const ENTERPRISE_USER = 'EnterpriseUserAccount';

// Allowlist for branch / parentBranch / prBranchName values before they
// are interpolated into shell command strings. Stricter than git's own
// ref-name rules — widen deliberately if a real branch fails.
const allowedChars = [
    '0-9', // ASCII digits
    'A-Za-z', // ASCII alphabets
    '\\p{Script_Extensions=Hiragana}', // Hiragana
    '\\p{Script_Extensions=Katakana}', // Katakana
    '\\p{Script_Extensions=Han}', // CJK Han (Kanji)
    '\\p{Script_Extensions=Hangul}', // Hangul
    '\\p{Script_Extensions=Greek}', // Greek (e.g. α β γ)
    ',._/#%@\\-+=()', // ASCII symbols (Common filename-safe symbols allowed by Git)
    '\\u3005', // Ideographic iteration mark: 々
    '\\u3010', // Full-width opening black lenticular bracket: 【
    '\\u3011', // Full-width closing black lenticular bracket: 】
    '\\uff1a', // Full-width colon: ：
    '\\uff08', // Full-width opening parenthesis: （
    '\\uff09', // Full-width closing parenthesis: ）
    '\\u3000', // Full-width space
    '\\uff10-\\uff19', // Full-width digits: ０-９
    '\\uff21-\\uff3a', // Full-width uppercase letters: Ａ-Ｚ
    '\\uff41-\\uff5a' // Full-width lowercase letters: ａ-ｚ
];
const BRANCH_NAME_ALLOWED_CHAR_RE = new RegExp(`^[${allowedChars.join('')}]+$`, 'u');
const BRANCH_NAME_DANGEROUS_CHAR_RE = /['"`;!$&<>|]/u;

/**
 * Trim shell command indents
 * @param {String[]} commands
 * @returns {String}
 */
function trimIndentJoin(commands) {
    return commands.map(s => s.trimStart()).join(' ');
}

/**
 * Escape quotes (single quote) for single quote enclosure
 * @param {String} command escape command
 * @returns {String}
 */
function escapeForSingleQuoteEnclosure(command) {
    return command.replace(/'/g, `'"'"'`);
}

/**
 * Escape quotes (double or back quote) for double quote enclosure
 * @param {String} command escape command
 * @returns {String}
 */
function escapeForDoubleQuoteEnclosure(command) {
    return command.replace(/"/g, '\\"').replace(/`/g, '\\`');
}

/**
 * Escape dollar for double quote enclosure
 * @param {String} command escape command
 * @returns {String}
 */
function escapeDollarForDoubleQuoteEnclosure(command) {
    return command.replace(/\$/g, '\\$');
}

/**
 * Throw error with error code
 * @param {Number} errorCode   Error code
 * @param {String} errorReason Error message
 * @throws {Error}             Throws error
 */
function throwError(errorReason, errorCode = 500) {
    const err = new Error(errorReason);

    err.statusCode = errorCode;
    throw err;
}

/**
 * Detect ASCII control characters (0x00-0x1F, 0x7F).
 * @param  {String} name branch-like name
 * @returns {Boolean}    true when control chars are included
 */
function hasControlCharacters(name) {
    for (const char of name) {
        const codePoint = char.codePointAt(0);

        if (codePoint <= 0x1f || codePoint === 0x7f) {
            return true;
        }
    }

    return false;
}

/**
 * Validate branch-like names used in shell command interpolation.
 * @param  {String} name branch-like name
 * @returns {Boolean}    true when the name is safe
 */
function isSafeBranchName(name) {
    if (typeof name !== 'string' || name.length === 0) {
        return false;
    }

    return (
        BRANCH_NAME_ALLOWED_CHAR_RE.test(name) &&
        !hasControlCharacters(name) &&
        !BRANCH_NAME_DANGEROUS_CHAR_RE.test(name)
    );
}

const SENSITIVE_KEY_RE = /token|authoriz|authentic|secret|password|cookie|^auth$|api[_-]?key/i;

/**
 * Deep-copy an error-like object, redacting any property whose key matches
 * the sensitive-key pattern. Used to keep Octokit request-config (which
 * may carry an Authorization header) out of log output.
 * @param  {*} err  The error / value to sanitize.
 * @returns {*}     A sanitized copy safe to log.
 */
function sanitizeError(err) {
    if (err === null || typeof err !== 'object') {
        return err;
    }

    const seen = new WeakSet();

    /**
     * Recursively copy a value while redacting sensitive keys.
     * @param  {*} value Value to copy.
     * @returns {*}      Copied value with sensitive keys redacted.
     */
    function redact(value) {
        if (value === null || typeof value !== 'object') {
            return value;
        }
        if (seen.has(value)) {
            return '[Circular]';
        }
        seen.add(value);

        if (Array.isArray(value)) {
            return value.map(redact);
        }

        const out = {};

        Object.keys(value).forEach(key => {
            if (SENSITIVE_KEY_RE.test(key)) {
                out[key] = '[REDACTED]';
            } else {
                out[key] = redact(value[key]);
            }
        });

        return out;
    }

    return redact(err);
}

/**
 * Get repo information
 * @method getInfo
 * @param  {String}  scmUrl      scmUrl of the repo
 * @param  {String}  [rootDir]   Root dir of the pipeline
 * @return {Object}              An object with the owner, repo, host, branch, and rootDir
 */
function getInfo(scmUrl, rootDir) {
    const matched = schema.config.regex.CHECKOUT_URL.exec(scmUrl);

    // Check if regex did not pass
    if (!matched) {
        throwError(`Invalid scmUrl: ${scmUrl}`, 400);
    }

    const branch = matched[MATCH_COMPONENT_BRANCH_NAME];
    const rootDirFromScmUrl = matched[MATCH_COMPONENT_ROOTDIR_NAME];

    return {
        owner: matched[MATCH_COMPONENT_USER_NAME],
        repo: matched[MATCH_COMPONENT_REPO_NAME],
        host: matched[MATCH_COMPONENT_HOST_NAME],
        branch: branch ? branch.slice(1) : undefined,
        rootDir: rootDir || (rootDirFromScmUrl ? rootDirFromScmUrl.slice(1) : undefined)
    };
}

class GithubScm extends Scm {
    withRequestCache(requestCache, method) {
        if (!(requestCache instanceof Map)) {
            return method();
        }

        return getRequestCacheStorage().run(requestCache, method);
    }

    /**
     * Github command to run
     * @method _githubCommand
     * @param  {Object}      options              An object that tells what command & params to run
     * @param  {String}      options.action       Github method. For example: get
     * @param  {String}      options.token        Github token used for authentication of requests
     * @param  {Object}      options.params       Parameters to run with
     * @param  {String}      [options.scopeType]  Type of request to make. Default is 'repos'
     * @param  {String}      [options.route]      Route for octokit.request()
     * @param  {Function}    callback             Callback function from github API
     */
    _githubCommand(options, callback) {
        const config = { auth: `token ${options.token}`, ...this.octokitConfig };
        const octokit = new Octokit(config);
        const scopeType = options.scopeType || 'repos';

        if (scopeType === 'request' || scopeType === 'paginate') {
            // for deprecation of 'octokit.repos.getById({id})'
            // ref: https://github.com/octokit/rest.js/releases/tag/v16.0.1
            // octokit return response code as `response.status`, but screwdriver usually use `response.statusCode`
            octokit[scopeType](options.route, options.params)
                .then(response => {
                    response.statusCode = response.status;
                    callback(null, response);
                })
                .catch(err => {
                    err.statusCode = err.status;
                    callback(err);
                });
        } else {
            octokit[scopeType][options.action](options.params)
                .then(response => {
                    response.statusCode = response.status;
                    callback(null, response);
                })
                .catch(err => {
                    err.statusCode = err.status;
                    callback(err);
                });
        }
    }

    /**
     * Constructor
     * @method constructor
     * @param  {Object}  config                      Configuration object
     * @param  {Boolean} [config.privateRepo=false]  Request 'repo' scope, which allows read/write access for public & private repos
     * @param  {String}  [config.gheHost=null]       If using GitHub Enterprise, the host/port of the deployed instance
     * @param  {String}  [config.gheProtocol=https]  If using GitHub Enterprise, the protocol to use
     * @param  {String}  [config.username=sd-buildbot]           GitHub username for checkout
     * @param  {String}  [config.email=dev-null@screwdriver.cd]  GitHub user email for checkout
     * @param  {Object}  [options.readOnly={}]       Read-only SCM instance config with: enabled, username, accessToken, cloneType
     * @param  {Boolean} [config.https=false]        Is the Screwdriver API running over HTTPS
     * @param  {String}  config.oauthClientId        OAuth Client ID provided by GitHub application
     * @param  {String}  config.oauthClientSecret    OAuth Client Secret provided by GitHub application
     * @param  {Object}  [config.fusebox={}]         Circuit Breaker configuration
     * @param  {Number}  [config.githubMaxConcurrency=10]  Maximum GitHub API requests in flight per token
     * @param  {String}  config.secret               Secret to validate the signature of webhook events
     * @param  {Boolean} [config.gheCloud=false]     Flag set to true if using Github Enterprise Cloud
     * @param  {Boolean} [config.gheCloudSlug]       The Github Enterprise Cloud Slug
     * @param  {Boolean} [config.gheCloudCookie]     The Github Enterprise Cloud Cookie name
     * @param  {Boolean} [config.gheCloudContext]    The Github Enterprise Cloud scm context
     * @param  {String}  config.githubGraphQLUrl     GraphQL endpoint for GitHub https://api.github.com/graphql
     * @param  {String[]} [config.sshHostKey]        Pinned SSH host keys for the checkout host, one per algorithm,
     *                                                each a full known_hosts-format line ("<host> <keytype>
     *                                                <base64key>") exactly as published, e.g. by
     *                                                https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints.
     *                                                When set, checkout pins the host key instead of trusting it
     *                                                on first use.
     * @return {GithubScm}
     */
    constructor(config = {}) {
        super();

        // Validate configuration
        this.config = joi.attempt(
            config,
            joi
                .object()
                .keys({
                    privateRepo: joi.boolean().optional().default(false),
                    gheProtocol: joi.string().optional().default('https'),
                    gheHost: joi.string().optional().description('GitHub Enterprise host'),
                    username: joi.string().optional().default('sd-buildbot'),
                    email: joi.string().optional().default('dev-null@screwdriver.cd'),
                    commentUserToken: joi.string().optional().description('Token for PR comments'),
                    autoDeployKeyGeneration: joi.boolean().optional().default(false),
                    readOnly: joi
                        .object()
                        .keys({
                            enabled: joi.boolean().optional(),
                            username: joi.string().optional(),
                            accessToken: joi.string().optional(),
                            cloneType: joi.string().valid('https', 'ssh').optional().default('https')
                        })
                        .optional()
                        .default({}),
                    https: joi.boolean().optional().default(false),
                    oauthClientId: joi.string().required(),
                    oauthClientSecret: joi.string().required(),
                    fusebox: joi.object().default({}),
                    githubMaxConcurrency: joi.number().integer().min(1).optional().default(10),
                    secret: joi.string().required(),
                    gheCloud: joi.boolean().optional().default(false),
                    gheCloudSlug: joi.string().optional(),
                    gheCloudCookie: joi.string().optional(),
                    gheCloudContext: joi.string().optional(),
                    githubGraphQLUrl: joi.string().optional().default('https://api.github.com/graphql'),
                    // Pinned SSH host keys for the checkout host, one entry per algorithm (e.g.
                    // rsa/ecdsa/ed25519), each a full known_hosts-format line ("<host> <keytype>
                    // <base64key>") exactly as published (e.g. GitHub's SSH key fingerprints page
                    // lists these ready to paste, hostname included) -- copy-paste, no editing.
                    // When set, checkout uses StrictHostKeyChecking yes against a pre-seeded
                    // known_hosts instead of accept-new's trust-on-first-use. Optional and
                    // additive: omitting it preserves today's accept-new behavior exactly.
                    sshHostKey: joi
                        .array()
                        .items(
                            joi
                                .string()
                                .pattern(/^\S+\s+\S+\s+\S+$/, 'known_hosts entry "<host> <keytype> <base64key>"')
                        )
                        .optional()
                })
                .unknown(true),
            'Invalid config for GitHub'
        );

        this.octokitConfig = {};

        if (this.config.gheHost) {
            this.octokitConfig.baseUrl = `${this.config.gheProtocol}://${this.config.gheHost}/api/v3`;
        }

        // eslint-disable-next-line no-underscore-dangle
        this.breaker = this._createBreakerWithTimeout();

        this.scmGithubGQL = config.gheCloud
            ? new ScmGithubGraphQL({
                  graphqlUrl: this.config.githubGraphQLUrl
              })
            : null;
    }

    /**
     * Create a breaker instance with custom timeout
     * @method _createBreakerWithTimeout
     * @param  {Number}  [timeoutMultiplier=1]  Multiplier for the base timeout, capped at MAX_BREAKER_TIMEOUT_MULTIPLIER
     * @return {Breaker}                        A new Breaker instance with adjusted timeout
     * @private
     */
    _createBreakerWithTimeout(timeoutMultiplier = 1) {
        const breakerConfig = (this.config.fusebox && this.config.fusebox.breaker) || {};
        const baseTimeout = breakerConfig.timeout || 10000;
        const cappedMultiplier = Math.min(timeoutMultiplier, MAX_BREAKER_TIMEOUT_MULTIPLIER);

        const breaker = new Breaker(this._githubCommand.bind(this), {
            shouldRetry: err => err && err.statusCode && !(err.statusCode >= 400 && err.statusCode < 500),
            retry: this.config.fusebox.retry,
            breaker: {
                ...breakerConfig,
                timeout: baseTimeout * cappedMultiplier,
                errorFn(err) {
                    if (err.statusCode) {
                        return !(err.statusCode >= 400 && err.statusCode < 500);
                    }

                    return true;
                }
            }
        });
        const runCommand = breaker.runCommand.bind(breaker);
        const { githubMaxConcurrency } = this.config;

        // Limit requests in flight per token to stay under GitHub's secondary rate limit.
        // The slot is taken outside the breaker, so time spent queued does not count toward its timeout.
        breaker.runCommand = (options, ...rest) =>
            withTokenLimit(options && options.token, githubMaxConcurrency, () => runCommand(options, ...rest));

        return breaker;
    }

    /**
     * Look up a repo by SCM URI
     * @async  lookupScmUri
     * @param  {Object}     config
     * @param  {Object}     config.scmUri       The SCM URI to look up relevant info
     * @param  {Object}     [config.scmRepo]    The SCM repository to look up
     * @param  {Object}     config.token        Service token to authenticate with Github
     * @return {Promise}                        Resolves to an object containing repository-related information
     */
    async lookupScmUri({ scmUri, scmRepo, token }) {
        return cacheBy({
            scope: 'lookupScmUri',
            params: {
                scmUri,
                scmRepoName: scmRepo ? scmRepo.name : null,
                scmRepoBranch: scmRepo ? scmRepo.branch : null,
                scmRepoPrivateRepo: scmRepo ? scmRepo.privateRepo || false : null,
                token: scmRepo ? null : token
            },
            fetcher: async () => {
                const parts = scmUri.split(':');
                const [scmHost, scmId, scmBranch, ...rootDirParts] = parts;
                const rootDir = rootDirParts.join(':');

                let repoFullName;
                let defaultBranch;
                let privateRepo;

                if (scmRepo) {
                    repoFullName = scmRepo.name;
                    privateRepo = scmRepo.privateRepo || false;
                    defaultBranch = scmRepo.branch;
                } else {
                    try {
                        const myHost = this.config.gheHost || 'github.com';

                        if (scmHost !== myHost) {
                            throwError(
                                `Pipeline's scmHost ${scmHost} does not match with user's scmHost ${this.config.gheHost}`,
                                403
                            );
                        }
                        // https://github.com/octokit/rest.js/issues/163
                        const repo = await this.breaker.runCommand({
                            scopeType: 'request',
                            route: 'GET /repositories/:id',
                            token,
                            params: { id: scmId }
                        });

                        repoFullName = repo.data.full_name;
                        defaultBranch = repo.data.default_branch;
                        privateRepo = repo.data.private && repo.data.visibility === 'private';
                    } catch (err) {
                        logger.error('Failed to lookupScmUri: ', sanitizeError(err));
                        throw err;
                    }
                }

                const [repoOwner, repoName] = repoFullName.split('/');

                return {
                    branch: scmBranch || defaultBranch,
                    host: scmHost,
                    repo: repoName,
                    owner: repoOwner,
                    rootDir: rootDir || '',
                    privateRepo
                };
            }
        });
    }

    /**
     * Promise to wait a certain number of seconds
     *
     * Might make this centralized for other tests to leverage
     *
     * @method promiseToWait
     * @param  {Number}      timeToWait  Number of seconds to wait before continuing the chain
     * @return {Promise}
     */
    promiseToWait(timeToWait) {
        return new Promise(resolve => {
            setTimeout(() => resolve(), timeToWait * 1000);
        });
    }

    /**
     * Wait computing mergeability
     * @async  waitPrMergeable
     * @param  {Object}   config
     * @param  {String}   config.scmUri     The scmUri to get PR info of
     * @param  {String}   config.token      The token used to authenticate to the SCM
     * @param  {Object}   [config.scmRepo]  The SCM repository to look up
     * @param  {Integer}  config.prNum      The PR number used to fetch the PR
     * @param  {Integer}  count             The polling count
     * @return {Promise}                    Resolves to object containing result of computing mergeability
     *                                      The parameter of success exists for testing
     */
    async waitPrMergeability({ scmUri, token, scmRepo, prNum }, count) {
        try {
            const pullRequestInfo = await this.getPrInfo({ scmUri, token, scmRepo, prNum });

            if (pullRequestInfo.mergeable !== null && pullRequestInfo.mergeable !== undefined) {
                return { success: pullRequestInfo.mergeable, pullRequestInfo };
            }
            if (count >= POLLING_MAX_ATTEMPT - 1) {
                logger.warn(`Computing mergerbility did not finish. scmUri: ${scmUri}, prNum: ${prNum}`);

                return { success: false, pullRequestInfo };
            }

            await this.promiseToWait(POLLING_INTERVAL);
        } catch (err) {
            logger.error('Failed to getPrInfo: ', sanitizeError(err));
            throw err;
        }

        return this.waitPrMergeability({ scmUri, token, scmRepo, prNum }, count + 1);
    }

    /**
     * Get all the comments of a particular Pull Request
     * @async  prComments
     * @param  {Object}   scmInfo           The information regarding SCM like repo, owner
     * @param  {Integer}  prNum             The PR number used to fetch the PR
     * @param  {String}   token             The PA token of the owner
     * @return {Promise}                    Resolves to object containing the list of comments of this PR
     */
    async prComments(scmInfo, prNum, token) {
        try {
            const { data } = await this.breaker.runCommand({
                action: 'listComments',
                scopeType: 'issues',
                token,
                params: {
                    issue_number: prNum,
                    owner: scmInfo.owner,
                    repo: scmInfo.repo
                }
            });

            return {
                comments: data
            };
        } catch (err) {
            logger.error('Failed to fetch PR comments: ', sanitizeError(err));

            return null;
        }
    }

    /**
     * Edit a particular comment in the PR
     * @async  editPrComment
     * @param  {Integer}  commentId         The id of the particular comment to be edited
     * @param  {Object}   scmInfo           The information regarding SCM like repo, owner
     * @param  {String}   comment           The new comment body
     * @return {Promise}                    Resolves to object containing PR comment info
     */
    async editPrComment(commentId, scmInfo, comment) {
        try {
            const pullRequestComment = await this.breaker.runCommand({
                action: 'updateComment',
                scopeType: 'issues',
                token: this.config.commentUserToken, // need to use a token with public_repo permissions
                params: {
                    owner: scmInfo.owner,
                    repo: scmInfo.repo,
                    comment_id: commentId,
                    body: comment
                }
            });

            return pullRequestComment;
        } catch (err) {
            logger.error('Failed to edit PR comment: ', sanitizeError(err));

            return null;
        }
    }

    /**
     * Generate a deploy private and public key pair
     * @async  generateDeployKey
     * @return {Promise}                    Resolves to object containing the public and private key pair
     */
    async generateDeployKey() {
        const tmpDir = await fs.promises.mkdtemp(Path.join(os.tmpdir(), 'sd-deploykey-'));
        const location = Path.join(tmpDir, `keys_rsa_${crypto.randomBytes(8).toString('hex')}`);
        const comment = this.config.email;
        const password = DEPLOY_KEY_GENERATOR_CONFIG.DEPLOY_KEYS_PASSWORD;
        const format = DEPLOY_KEY_GENERATOR_CONFIG.DEPLOY_KEYS_FORMAT;

        try {
            return await new Promise((resolve, reject) => {
                keygen(
                    {
                        location,
                        comment,
                        password,
                        read: true,
                        format
                    },
                    (err, keyPair) => {
                        if (err) {
                            logger.error('Failed to create keys: ', sanitizeError(err));

                            return reject(err);
                        }

                        return resolve(keyPair);
                    }
                );
            });
        } finally {
            await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
        }
    }

    /**
     * Adds deploy public key to the github repo and returns the private key
     * @async  _addDeployKey
     * @param  {Object}     config
     * @param  {Object}     config.token        Admin token for repo
     * @param  {String}     config.checkoutUrl  The checkoutUrl to parse
     * @return {Promise}                        Resolves to the private key string
     */
    async _addDeployKey(config) {
        const { token, checkoutUrl } = config;
        const { owner, repo } = getInfo(checkoutUrl);
        const { pubKey, key } = await this.generateDeployKey();

        try {
            await this.breaker.runCommand({
                action: 'createDeployKey',
                token,
                params: {
                    owner,
                    repo,
                    title: DEPLOY_KEY_GENERATOR_CONFIG.DEPLOY_KEY_TITLE,
                    key: pubKey,
                    read_only: true
                }
            });

            return key;
        } catch (err) {
            logger.error('Failed to add token: ', sanitizeError(err));
            throw err;
        }
    }

    /**
     * Get the webhook events mapping of screwdriver events and scm events
     * @method _getWebhookEventsMapping
     * @return {Object}     Returns a mapping of the events
     */
    _getWebhookEventsMapping() {
        return {
            pr: 'pull_request',
            release: 'release',
            tag: 'create',
            commit: 'push'
        };
    }

    /**
     * Look up a webhook from a repo
     * @async  _findWebhook
     * @param  {Object}     config
     * @param  {Object}     config.scmInfo      Data about repo
     * @param  {String}     config.token        Admin token for repo
     * @param  {Number}     config.page         Pagination: page number to search next
     * @param  {String}     config.url          Url for webhook notifications
     * @return {Promise}                        Resolves to a list of hooks
     */
    async _findWebhook(config) {
        try {
            const hooks = await this.breaker.runCommand({
                action: 'listWebhooks',
                token: config.token,
                params: {
                    owner: config.scmInfo.owner,
                    repo: config.scmInfo.repo,
                    page: config.page,
                    per_page: WEBHOOK_PAGE_SIZE
                }
            });

            const screwdriverHook = hooks.data.find(hook => hoek.reach(hook, 'config.url') === config.url);

            if (!screwdriverHook && hooks.data.length === WEBHOOK_PAGE_SIZE) {
                config.page += 1;

                return this._findWebhook(config);
            }

            return screwdriverHook;
        } catch (err) {
            logger.error('Failed to findWebhook: ', sanitizeError(err));
            throw err;
        }
    }

    /**
     * Create or edit a webhook (edits if hookInfo exists)
     * @async _createWebhook
     * @param  {Object}     config
     * @param  {Object}     [config.hookInfo]   Information about a existing webhook
     * @param  {Object}     config.scmInfo      Information about the repo
     * @param  {String}     config.token        Admin token for repo
     * @param  {String}     config.url          Payload destination url for webhook notifications
     * @param  {String}     config.actions      Actions for the webhook events
     * @return {Promise}                        Resolves when complete
     */
    async _createWebhook(config) {
        let action = 'createWebhook';
        const params = {
            active: true,
            events: config.actions.length === 0 ? ['push', 'pull_request', 'create', 'release'] : config.actions,
            owner: config.scmInfo.owner,
            repo: config.scmInfo.repo,
            name: 'web',
            config: {
                content_type: 'json',
                secret: this.config.secret,
                url: config.url
            }
        };

        if (config.hookInfo) {
            action = 'updateWebhook';
            Object.assign(params, { hook_id: config.hookInfo.id });
        }

        try {
            const hooks = await this.breaker.runCommand({
                action,
                token: config.token,
                params
            });

            return hooks.data;
        } catch (err) {
            logger.error('Failed to createWebhook: ', sanitizeError(err));
            throw err;
        }
    }

    /**
     * Adds the Screwdriver webhook to the Github repository
     * @async  _addWebhook
     * @param  {Object}    config             Config object
     * @param  {String}    config.scmUri      The SCM URI to add the webhook to
     * @param  {String}    config.token       Service token to authenticate with Github
     * @param  {Object}    [config.scmRepo]   The SCM repo to look up
     * @param  {String}    config.webhookUrl  The URL to use for the webhook notifications
     * @param  {Array}     config.actions     The list of actions to be added for this webhook
     * @return {Promise}                      Resolve means operation completed without failure
     */
    async _addWebhook(config) {
        const lookupConfig = {
            scmUri: config.scmUri,
            token: config.token
        };

        if (config.scmRepo) {
            lookupConfig.scmRepo = config.scmRepo;
        }

        const scmInfo = await this.lookupScmUri(lookupConfig);
        const hookInfo = await this._findWebhook({
            scmInfo,
            url: config.webhookUrl,
            page: 1,
            token: config.token
        });

        return this._createWebhook({
            hookInfo,
            scmInfo,
            actions: config.actions,
            token: config.token,
            url: config.webhookUrl
        });
    }

    /**
     * Build the one-time SSH config + optional known_hosts seed used to trust the checkout host
     * @method _buildSshHostTrust
     * @param  {String}  ghHost  Host to checkout source code from
     * @return {Object}          { gitConfigB64, knownHostsB64, hasPinnedHostKeys }
     * @private
     */
    _buildSshHostTrust(ghHost) {
        const pinnedHostKeys = this.config.sshHostKey;
        const hasPinnedHostKeys = Array.isArray(pinnedHostKeys) && pinnedHostKeys.length > 0;
        // Pinned keys let us fully verify the host key instead of trusting it on first use.
        const strictHostKeyChecking = hasPinnedHostKeys ? 'yes' : 'accept-new';
        const gitConfigString = `
        Host ${ghHost}
            StrictHostKeyChecking ${strictHostKeyChecking}
        `; // config to permit SCM host for one time SSH connect
        const gitConfigB64 = Buffer.from(gitConfigString).toString('base64'); // encode the config to b64 to maintain format
        // One known_hosts line per pinned key (e.g. one per algorithm: rsa/ecdsa/ed25519) so
        // pinning works regardless of which algorithm the build container's SSH client negotiates.
        // Entries are already full known_hosts lines (host keytype base64key) -- written as-is.
        const knownHostsB64 = hasPinnedHostKeys ? Buffer.from(`${pinnedHostKeys.join('\n')}\n`).toString('base64') : '';

        return { gitConfigB64, knownHostsB64, hasPinnedHostKeys };
    }

    /**
     * Get the command to check out source code from a repository
     * @async  _getCheckoutCommand
     * @param  {Object}    config
     * @param  {String}    config.branch         Pipeline branch
     * @param  {String}    config.host           Scm host to checkout source code from
     * @param  {String}    config.org            Scm org name
     * @param  {String}    config.repo           Scm repo name
     * @param  {String}    config.sha            Commit sha
     * @param  {String}    [config.commitBranch] Commit branch
     * @param  {String}    [config.prRef]        PR reference (can be a PR branch or reference)
     * @param  {String}    [config.rootDir]      Root directory
     * @param  {String}    [config.scmContext]   The scm context name
     * @param  {String}    [config.manifest]     Repo manifest URL (only defined if `screwdriver.cd/repoManifest` annotation is)
     * @param  {Object}    [config.parentConfig] Config for parent pipeline
     * @return {Promise}                         Resolves to object containing name and checkout commands
     */
    async _getCheckoutCommand(config) {
        const checkoutUrl = `${config.host}/${config.org}/${config.repo}`; // URL for https
        const sshCheckoutUrl = `git@${config.host}:${config.org}/${config.repo}`; // URL for ssh
        const branch = config.commitBranch ? config.commitBranch : config.branch; // use commit branch

        if (!isSafeBranchName(branch)) {
            throwError(`Invalid branch name: ${branch}`, 400);
        }
        const singleQuoteEscapedBranch = escapeForSingleQuoteEnclosure(branch);
        const doubleQuoteEscapedBranch = escapeForDoubleQuoteEnclosure(
            escapeDollarForDoubleQuoteEnclosure(singleQuoteEscapedBranch)
        );
        const ghHost = config.host || 'github.com'; // URL for host to checkout from
        const { gitConfigB64, knownHostsB64, hasPinnedHostKeys } = this._buildSshHostTrust(ghHost);

        const command = [];

        command.push(
            // eslint-disable-next-line no-template-curly-in-string
            "export SD_GIT_WRAPPER=\"$(if [ `uname` = 'Darwin' ] || [ ${SD_HAB_ENABLED:-false} = 'false' ]; then echo 'eval'; else echo 'sd-step exec core/git'; fi)\"",
            // eslint-disable-next-line prettier/prettier
            trimIndentJoin([
                'if [ ! -z $SD_SCM_DEPLOY_KEY ]; then',
                '    export SCM_CLONE_TYPE=ssh;',
                'fi'
            ]),
            // Set recursive option
            trimIndentJoin([
                'if [ ! -z $GIT_RECURSIVE_CLONE ] && [ $GIT_RECURSIVE_CLONE = false ]; then',
                '    export GIT_RECURSIVE_OPTION="";',
                'else',
                '    export GIT_RECURSIVE_OPTION="--recursive --shallow-submodules";',
                'fi'
            ]),
            // Set sparse option
            trimIndentJoin([
                'if [ ! -z "$GIT_SPARSE_CHECKOUT_PATH" ]; then',
                '    export GIT_SPARSE_OPTION="--no-checkout";',
                'else',
                '    export GIT_SPARSE_OPTION="";',
                'fi'
            ])
        );

        // Export environment variables
        command.push('echo Exporting environment variables');
        // Use read-only clone type
        if (hoek.reach(this.config, 'readOnly.enabled')) {
            if (hoek.reach(this.config, 'readOnly.cloneType') === 'ssh') {
                command.push(`export SCM_URL=${sshCheckoutUrl}`);
            } else {
                command.push(
                    trimIndentJoin([
                        'if [ ! -z $SCM_USERNAME ] && [ ! -z $SCM_ACCESS_TOKEN ]; then',
                        `    export SCM_URL=https://$SCM_USERNAME:$SCM_ACCESS_TOKEN@${checkoutUrl};`,
                        'else',
                        `    export SCM_URL=https://${checkoutUrl};`,
                        'fi'
                    ])
                );
            }
        } else {
            command.push(
                trimIndentJoin([
                    'if [ ! -z $SCM_CLONE_TYPE ] && [ $SCM_CLONE_TYPE = ssh ]; then',
                    `    export SCM_URL=${sshCheckoutUrl};`,
                    'elif [ ! -z $SCM_USERNAME ] && [ ! -z $SCM_ACCESS_TOKEN ];',
                    `    then export SCM_URL=https://$SCM_USERNAME:$SCM_ACCESS_TOKEN@${checkoutUrl};`,
                    'else',
                    `    export SCM_URL=https://${checkoutUrl};`,
                    'fi'
                ])
            );
        }

        command.push(
            'export GIT_URL=$SCM_URL.git',
            // git 1.7.1 doesn't support --no-edit with merge, this should do same thing
            'export GIT_MERGE_AUTOEDIT=no',
            // Configure git to use SSH based checkout
            // 1. Check for presence of deploy keys and clone type
            // 2. Store the deploy private key to /tmp/git_key
            // 3. Give it the necessary permissions and set env var to instruct git to use the key
            // 4. Add SCM host as a known host by adding config to ~/.ssh/config
            trimIndentJoin([
                'if [ ! -z $SD_SCM_DEPLOY_KEY ] && [ $SCM_CLONE_TYPE = ssh ]; then',
                '    echo $SD_SCM_DEPLOY_KEY | base64 -d > /tmp/git_key && echo "" >> /tmp/git_key &&',
                '    chmod 600 /tmp/git_key && export GIT_SSH_COMMAND="ssh -i /tmp/git_key" &&',
                `    mkdir -p ~/.ssh/ && printf "%s\n" "${gitConfigB64}" | base64 -d >> ~/.ssh/config${
                    hasPinnedHostKeys ? ' &&' : ';'
                }`,
                ...(hasPinnedHostKeys
                    ? [`    printf "%s\n" "${knownHostsB64}" | base64 -d >> ~/.ssh/known_hosts;`]
                    : []),
                'fi'
            ]),
            // Set config
            trimIndentJoin([
                'if [ ! -z $SD_SKIP_REPOSITORY_CLONE ] && [ $SD_SKIP_REPOSITORY_CLONE = true ] && ! $SD_GIT_WRAPPER "git -v" >/dev/null 2>&1; then',
                `    echo 'Skipping git config';`,
                'else',
                '    echo "Setting user name and user email";',
                `    $SD_GIT_WRAPPER "git config --global user.name ${this.config.username}";`,
                `    $SD_GIT_WRAPPER "git config --global user.email ${this.config.email}";`,
                'fi'
            ]),
            // Set final checkout dir, default to SD_SOURCE_DIR for backward compatibility
            'export SD_CHECKOUT_DIR_FINAL=$SD_SOURCE_DIR',
            trimIndentJoin([
                'if [ ! -z $SD_CHECKOUT_DIR ]; then',
                '    export SD_CHECKOUT_DIR_FINAL=$SD_CHECKOUT_DIR;',
                'fi'
            ])
        );

        // Checkout config pipeline if this is a child pipeline
        if (config.parentConfig) {
            const parentCheckoutUrl = `${config.parentConfig.host}/${config.parentConfig.org}/${config.parentConfig.repo}`; // URL for https
            const parentSshCheckoutUrl = `git@${config.parentConfig.host}:${config.parentConfig.org}/${config.parentConfig.repo}`; // URL for ssh
            const parentBranch = config.parentConfig.branch;

            if (!isSafeBranchName(parentBranch)) {
                throwError(`Invalid parent branch name: ${parentBranch}`, 400);
            }
            const escapedParentBranch = escapeForDoubleQuoteEnclosure(escapeForSingleQuoteEnclosure(parentBranch));
            const externalConfigDir = '$SD_ROOT_DIR/config';

            command.push(
                trimIndentJoin([
                    'if [ ! -z $SCM_CLONE_TYPE ] && [ $SCM_CLONE_TYPE = ssh ]; then',
                    `    export CONFIG_URL=${parentSshCheckoutUrl};`,
                    'elif [ ! -z $SCM_USERNAME ] && [ ! -z $SCM_ACCESS_TOKEN ]; then',
                    `    export CONFIG_URL=https://$SCM_USERNAME:$SCM_ACCESS_TOKEN@${parentCheckoutUrl};`,
                    'else',
                    `    export CONFIG_URL=https://${parentCheckoutUrl};`,
                    'fi'
                ]),
                // Git clone
                `export SD_CONFIG_DIR=${externalConfigDir}`,
                trimIndentJoin([
                    'if [ ! -z $SD_SKIP_REPOSITORY_CLONE ] && [ $SD_SKIP_REPOSITORY_CLONE = true ]; then',
                    `    echo 'Skipping cloning ${checkoutUrl}, on branch ${singleQuoteEscapedBranch}';`,
                    'else',
                    `    echo 'Cloning external config repo ${parentCheckoutUrl}';`,
                    '    if [ ! -z $GIT_SHALLOW_CLONE ] && [ $GIT_SHALLOW_CLONE = false ]; then',
                    `        $SD_GIT_WRAPPER "git clone $GIT_SPARSE_OPTION $GIT_RECURSIVE_OPTION --quiet --progress --branch '${escapedParentBranch}' $CONFIG_URL $SD_CONFIG_DIR";`,
                    '    else',
                    '        if [ ! -z "$GIT_SHALLOW_CLONE_SINCE" ]; then',
                    '            export GIT_SHALLOW_CLONE_DEPTH_OPTION="--shallow-since=\'$GIT_SHALLOW_CLONE_SINCE\'";',
                    '        else',
                    '            if [ -z $GIT_SHALLOW_CLONE_DEPTH ]; then',
                    '                export GIT_SHALLOW_CLONE_DEPTH=50;',
                    '            fi;',
                    '            export GIT_SHALLOW_CLONE_DEPTH_OPTION="--depth=$GIT_SHALLOW_CLONE_DEPTH";',
                    '        fi;',
                    '        export GIT_SHALLOW_CLONE_BRANCH="--no-single-branch";',
                    '        if [ "$GIT_SHALLOW_CLONE_SINGLE_BRANCH" = true ]; then',
                    '            export GIT_SHALLOW_CLONE_BRANCH="";',
                    '        fi;',
                    `        $SD_GIT_WRAPPER "git clone $GIT_SHALLOW_CLONE_DEPTH_OPTION $GIT_SHALLOW_CLONE_BRANCH $GIT_SPARSE_OPTION $GIT_RECURSIVE_OPTION --quiet --progress --branch '${escapedParentBranch}' $CONFIG_URL $SD_CONFIG_DIR";`,
                    '    fi;',
                    // Sparse Checkout
                    '    if [ ! -z "$GIT_SPARSE_CHECKOUT_PATH" ]; then',
                    '        $SD_GIT_WRAPPER "git sparse-checkout set $GIT_SPARSE_CHECKOUT_PATH" && $SD_GIT_WRAPPER "git checkout";',
                    '    fi;',
                    // Reset to SHA
                    `    $SD_GIT_WRAPPER "git -C $SD_CONFIG_DIR reset --hard ${config.parentConfig.sha} --";`,
                    `    echo Reset external config repo to ${config.parentConfig.sha};`,
                    'fi'
                ])
            );
        }

        if (config.manifest) {
            const singleQuoteEscapedManifest = escapeForSingleQuoteEnclosure(config.manifest);
            const curlWrapper =
                '$(if curl --version > /dev/null 2>&1; ' +
                "then echo 'eval'; " +
                "else echo 'sd-step exec core/curl'; fi)";
            const grepWrapper =
                '$(if grep --version > /dev/null 2>&1; ' +
                "then echo 'eval'; " +
                "else echo 'sd-step exec core/grep'; fi)";

            const repoDownloadUrl = 'https://storage.googleapis.com/git-repo-downloads/repo';
            const sdRepoReleasesUrl = 'https://api.github.com/repos/screwdriver-cd/sd-repo/releases/latest';
            const sdRepoDownloadUrl =
                'https://github.com/screwdriver-cd/sd-repo/releases/download/v[0-9.]*/sd-repo_linux_amd64';
            const sdRepoReleasesFile = 'sd-repo-releases.html';
            const sdRepoLatestFile = 'sd-repo-latest';

            // sourcePath is the file created by `sd-repo` which contains the relative path to the source repository
            const sourcePath = 'sourcePath';

            command.push(
                `echo Checking out code using the repo manifest defined in '${singleQuoteEscapedManifest}'`,
                // Get the repo binary
                `${curlWrapper} "curl -s ${repoDownloadUrl} > /usr/local/bin/repo"`,
                'chmod a+x /usr/local/bin/repo',
                // Get the sd-repo binary and execute it
                `${curlWrapper} "curl -s ${sdRepoReleasesUrl} > ${sdRepoReleasesFile}"`,
                `${grepWrapper} "grep -E -o '${sdRepoDownloadUrl}' ${sdRepoReleasesFile} > ${sdRepoLatestFile}"`,
                `${curlWrapper} "curl -Ls $(cat ${sdRepoLatestFile}) > /usr/local/bin/sd-repo"`,
                'chmod a+x /usr/local/bin/sd-repo',
                `sd-repo -manifestUrl='${singleQuoteEscapedManifest}' -sourceRepo=${config.org}/${config.repo}`,
                // Export $SD_SOURCE_DIR to source repo path and cd into it
                trimIndentJoin([
                    `if [ $(cat ${sourcePath}) != "." ]; then`,
                    `    export SD_SOURCE_DIR=$SD_SOURCE_DIR/$(cat ${sourcePath});`,
                    'fi'
                ]),
                'cd $SD_SOURCE_DIR'
            );
        } else {
            const resetSha = config.prRef ? doubleQuoteEscapedBranch : config.sha;
            const resetEchoSha = config.prRef ? singleQuoteEscapedBranch : config.sha;

            command.push(
                trimIndentJoin([
                    // Git clone
                    'if [ ! -z $SD_SKIP_REPOSITORY_CLONE ] && [ $SD_SKIP_REPOSITORY_CLONE = true ]; then',
                    `    echo 'Skipping cloning ${checkoutUrl}, on branch ${singleQuoteEscapedBranch}';`,
                    'else',
                    `    echo 'Cloning ${checkoutUrl}, on branch ${singleQuoteEscapedBranch}';`,
                    '    if [ ! -z $GIT_SHALLOW_CLONE ] && [ $GIT_SHALLOW_CLONE = false ]; then',
                    `        $SD_GIT_WRAPPER "git clone $GIT_SPARSE_OPTION $GIT_RECURSIVE_OPTION --quiet --progress --branch '${doubleQuoteEscapedBranch}' $SCM_URL $SD_CHECKOUT_DIR_FINAL";`,
                    '    else',
                    '        if [ ! -z "$GIT_SHALLOW_CLONE_SINCE" ]; then',
                    '            export GIT_SHALLOW_CLONE_DEPTH_OPTION="--shallow-since=\'$GIT_SHALLOW_CLONE_SINCE\'";',
                    '        else',
                    '            if [ -z $GIT_SHALLOW_CLONE_DEPTH ]; then',
                    '                export GIT_SHALLOW_CLONE_DEPTH=50;',
                    '            fi;',
                    '            export GIT_SHALLOW_CLONE_DEPTH_OPTION="--depth=$GIT_SHALLOW_CLONE_DEPTH";',
                    '        fi;',
                    '        export GIT_SHALLOW_CLONE_BRANCH="--no-single-branch";',
                    '        if [ "$GIT_SHALLOW_CLONE_SINGLE_BRANCH" = true ]; then',
                    '            export GIT_SHALLOW_CLONE_BRANCH="";',
                    '        fi;',
                    `        $SD_GIT_WRAPPER "git clone $GIT_SHALLOW_CLONE_DEPTH_OPTION $GIT_SHALLOW_CLONE_BRANCH $GIT_SPARSE_OPTION $GIT_RECURSIVE_OPTION --quiet --progress --branch '${doubleQuoteEscapedBranch}' $SCM_URL $SD_CHECKOUT_DIR_FINAL";`,
                    '    fi;',
                    // Sparse Checkout
                    '    if [ ! -z "$GIT_SPARSE_CHECKOUT_PATH" ]; then',
                    '        $SD_GIT_WRAPPER "git sparse-checkout set $GIT_SPARSE_CHECKOUT_PATH" && $SD_GIT_WRAPPER "git checkout";',
                    '    fi;',
                    // Reset to SHA
                    ...(!config.prRef
                        ? [
                              trimIndentJoin([
                                  'if [ ! -z $GIT_SHALLOW_CLONE ] && [ $GIT_SHALLOW_CLONE = false ]; then',
                                  `    $SD_GIT_WRAPPER "git fetch origin '${config.sha}'";`,
                                  'else',
                                  `    $SD_GIT_WRAPPER "git fetch $GIT_SHALLOW_CLONE_DEPTH_OPTION origin '${config.sha}'";`,
                                  'fi;'
                              ])
                          ]
                        : []),
                    `    $SD_GIT_WRAPPER "git reset --hard '${resetSha}' --";`,
                    `    echo 'Reset to ${resetEchoSha}';`,
                    'fi'
                ])
            );
        }

        // For pull requests
        if (config.prRef) {
            const LOCAL_BRANCH_NAME = 'pr';
            const prRef = config.prRef.replace('merge', `head:${LOCAL_BRANCH_NAME}`);
            const baseRepo = config.prSource === 'fork' ? 'upstream' : 'origin';
            const prBranch = config.prBranchName;

            if (!isSafeBranchName(prBranch)) {
                throwError(`Invalid PR branch name: ${prBranch}`, 400);
            }
            const singleQuoteEscapedPrBranch = escapeForSingleQuoteEnclosure(prBranch);

            // Fetch a pull request
            command.push(
                `export PR_BASE_BRANCH_NAME='${singleQuoteEscapedBranch}'`,
                `export PR_BRANCH_NAME='${baseRepo}/${singleQuoteEscapedPrBranch}'`,
                `export GIT_BRANCH=origin/refs/${prRef}`,
                trimIndentJoin([
                    'if [ ! -z $SD_SKIP_REPOSITORY_CLONE ] && [ $SD_SKIP_REPOSITORY_CLONE = true ]; then',
                    `    echo 'Skipping fetching PR ${prRef}';`,
                    'else',
                    `    echo 'Fetching PR ${prRef}';`,
                    `    $SD_GIT_WRAPPER "git fetch origin ${prRef}";`,
                    `    echo 'Checking out the PR branch ${singleQuoteEscapedPrBranch}';`,
                    `    $SD_GIT_WRAPPER "git checkout ${LOCAL_BRANCH_NAME}";`,
                    `    $SD_GIT_WRAPPER "git merge '${doubleQuoteEscapedBranch}'";`,
                    'fi'
                ])
            );
        } else {
            command.push(`export GIT_BRANCH='origin/${singleQuoteEscapedBranch}'`);
        }

        if (!config.manifest) {
            // Init & Update submodule only when sd-repo is not used
            command.push(
                trimIndentJoin([
                    'if [ ! -z $SD_SKIP_REPOSITORY_CLONE ] && [ $SD_SKIP_REPOSITORY_CLONE = true ]; then',
                    `    echo 'Skipping submodule init and update';`,
                    'else',
                    '    if [ ! -z $GIT_RECURSIVE_CLONE ] && [ $GIT_RECURSIVE_CLONE = false ]; then',
                    '        $SD_GIT_WRAPPER "git submodule init";',
                    '    else',
                    '        $SD_GIT_WRAPPER "git submodule update --init --recursive --depth 1";',
                    '    fi;',
                    'fi'
                ])
            );

            // cd into rootDir after merging
            if (config.rootDir) {
                const escapedRootDir = escapeForSingleQuoteEnclosure(config.rootDir);

                command.push(
                    trimIndentJoin([
                        'if [ ! -z $SD_SKIP_REPOSITORY_CLONE ] && [ $SD_SKIP_REPOSITORY_CLONE = true ]; then',
                        `    mkdir -p '${escapedRootDir}';`,
                        'fi'
                    ]),
                    `cd '${escapedRootDir}'`
                );
            }
        }

        return {
            name: 'sd-checkout-code',
            command: command.join(' && ')
        };
    }

    /**
     * Get a list of names and references of opened PRs
     * @async  _getOpenedPRs
     * @param  {Object}      config
     * @param  {String}      config.scmUri      The scmUri to get opened PRs from
     * @param  {String}      config.token       The token used to authenticate with the SCM
     * @param  {Object}      [config.scmRepo]   The SCM repo to look up
     * @return {Promise}                        Resolves to an array of objects storing opened PR names and refs
     */
    async _getOpenedPRs({ scmUri, token, scmRepo }) {
        return cacheBy({
            scope: 'getOpenedPRs',
            params: {
                scmUri,
                scmRepoName: scmRepo ? scmRepo.name : null,
                token
            },
            fetcher: async () => {
                const lookupConfig = {
                    scmUri,
                    token
                };

                if (scmRepo) {
                    lookupConfig.scmRepo = scmRepo;
                }

                const { owner, repo } = await this.lookupScmUri(lookupConfig);

                try {
                    // Fetch every page: a PR missing here is treated as closed by pipeline sync.
                    // Each page is its own breaker call, so the timeout and retries apply per page.
                    const pullRequests = [];

                    for (let page = 1; page <= MAX_OPENED_PRS_PAGES; page += 1) {
                        // eslint-disable-next-line no-await-in-loop
                        const { data } = await this.breaker.runCommand({
                            action: 'list',
                            scopeType: 'pulls',
                            token,
                            params: {
                                owner,
                                repo,
                                state: 'open',
                                per_page: OPENED_PRS_PAGE_SIZE,
                                page
                            }
                        });

                        pullRequests.push(...data);

                        if (data.length < OPENED_PRS_PAGE_SIZE) {
                            break;
                        }

                        if (page === MAX_OPENED_PRS_PAGES) {
                            logger.warn(
                                `getOpenedPRs: ${owner}/${repo} has at least ${pullRequests.length} open pull requests, ` +
                                    'later pages are not fetched'
                            );
                        }
                    }

                    return pullRequests.map(pullRequest => ({
                        name: `PR-${pullRequest.number}`,
                        ref: `pull/${pullRequest.number}/merge`,
                        username: pullRequest.user.login,
                        title: pullRequest.title,
                        createTime: pullRequest.created_at,
                        url: pullRequest.html_url,
                        userProfile: pullRequest.user.html_url
                    }));
                } catch (err) {
                    logger.error('Failed to getOpenedPRs: ', sanitizeError(err));
                    throw err;
                }
            }
        });
    }

    /**
     * Get an owner's permissions on a repository
     * @async  _getPermissions
     * @param  {Object}   config
     * @param  {String}   config.scmUri      The scmUri to get permissions on
     * @param  {Object}   [config.scmRepo]   The SCM repo to look up
     * @param  {String}   config.token       The token used to authenticate to the SCM
     * @return {Promise}                     Resolves to the owner's repository permissions
     */
    async _getPermissions(config) {
        const lookupConfig = {
            scmUri: config.scmUri,
            token: config.token
        };

        if (config.scmRepo) {
            lookupConfig.scmRepo = config.scmRepo;
        }

        try {
            const scmInfo = await this.lookupScmUri(lookupConfig);

            const repo = await this.breaker.runCommand({
                action: 'get',
                token: config.token,
                params: {
                    owner: scmInfo.owner,
                    repo: scmInfo.repo
                }
            });
            const archived = repo.data.archived;

            return { ...repo.data.permissions, archived };
        } catch (err) {
            // Suspended user
            if (err.message.match(/suspend/i)) {
                logger.info(`User's account suspended for ${config.scmUri}, it will be removed from pipeline admins.`);

                return { admin: false, push: false, pull: false };
            }

            logger.error('Failed to getPermissions: ', sanitizeError(err));
            throw err;
        }
    }

    /**
     * Get a users permissions on an organization
     * @method _getOrgPermissions
     * @param  {Object}   config                  Configuration
     * @param  {String}   config.organization     The organization to get permissions on
     * @param  {String}   config.username         The user to check against
     * @param  {String}   config.token            The token used to authenticate to the SCM
     * @param  {String}   [config.scmContext]     The scm context name
     * @return {Promise}
     */
    async _getOrgPermissions(config) {
        const result = {
            admin: false,
            member: false
        };

        try {
            const permission = await this.breaker.runCommand({
                action: 'getMembershipForAuthenticatedUser',
                scopeType: 'orgs',
                token: config.token,
                params: {
                    org: config.organization
                }
            });
            const { role } = permission.data;
            const { state } = permission.data;

            if (state !== 'active') {
                return result;
            }

            result[role] = true;

            return result;
        } catch (err) {
            logger.error('Failed to getOrgPermissions: ', sanitizeError(err));
            throw err;
        }
    }

    /**
     * Get a commit sha for a specific repo#branch or pull request
     * @async  _getCommitSha
     * @param  {Object}   config
     * @param  {String}   config.scmUri     The scmUri to get commit sha of
     * @param  {String}   config.token      The token used to authenticate to the SCM
     * @param  {Integer}  [config.prNum]    The PR number used to fetch the PR
     * @param  {Object}   [config.scmRepo]  The SCM repo metadata
     * @return {Promise}                    Resolves to the commit SHA
     */
    async _getCommitSha(config) {
        if (config.prNum) {
            const { pullRequestInfo } = await this.waitPrMergeability(config, 0);

            return pullRequestInfo.sha;
        }

        const lookupConfig = {
            scmUri: config.scmUri,
            token: config.token
        };

        if (config.scmRepo) {
            lookupConfig.scmRepo = config.scmRepo;
        }

        const scmInfo = await this.lookupScmUri(lookupConfig);

        try {
            const branch = await this.breaker.runCommand({
                action: 'getBranch',
                token: config.token,
                params: {
                    branch: scmInfo.branch,
                    owner: scmInfo.owner,
                    repo: scmInfo.repo
                }
            });

            return branch.data.commit.sha;
        } catch (err) {
            logger.error('Failed to getCommitSha: ', sanitizeError(err));
            throw err;
        }
    }

    /**
     * Get a commit sha from a reference
     * @async  _getCommitRefSha
     * @param  {Object}   config
     * @param  {String}   config.token     The token used to authenticate to the SCM
     * @param  {String}   config.owner     The owner of the target repository
     * @param  {String}   config.repo      The target repository name
     * @param  {String}   config.ref       The reference which we want
     * @param  {String}   config.refType   The reference type. ex. branch is 'heads', tag is 'tags'.
     * @return {Promise}                   Resolves to the commit sha
     */
    async _getCommitRefSha(config) {
        try {
            const refObj = await this.breaker.runCommand({
                action: 'getRef',
                token: config.token,
                scopeType: 'git',
                params: {
                    owner: config.owner,
                    repo: config.repo,
                    ref: `${config.refType}/${config.ref}`
                }
            });

            if (refObj.data.object.type === 'tag') {
                // annotated tag
                const tagObj = await this.breaker.runCommand({
                    action: 'getTag',
                    token: config.token,
                    scopeType: 'git',
                    params: {
                        owner: config.owner,
                        repo: config.repo,
                        tag_sha: refObj.data.object.sha
                    }
                });

                return tagObj.data.object.sha;
            }
            if (refObj.data.object.type === 'commit') {
                // commit or lightweight tag
                return refObj.data.object.sha;
            }

            return throwError(`Cannot handle ${refObj.data.object.type} type`);
        } catch (err) {
            logger.error('Failed to getCommitRefSha: ', sanitizeError(err));
            throw err;
        }
    }

    /**
     * Update the commit status for a given repo and sha
     * @async  _updateCommitStatus
     * @param  {Object}   config
     * @param  {String}   config.scmUri       The scmUri to get permissions on
     * @param  {String}   config.sha          The sha to apply the status to
     * @param  {String}   config.buildStatus  The build status used for figuring out the commit status to set
     * @param  {String}   config.token        The token used to authenticate to the SCM
     * @param  {Object}   [config.scmRepo]   The SCM repo to look up
     * @param  {String}   config.jobName      Optional name of the job that finished
     * @param  {String}   config.url          Target url
     * @param  {Number}   config.pipelineId   Pipeline Id
     * @param  {String}   config.context      Status context
     * @param  {String}   config.description  Status description
     * @return {Promise}                      Resolves when operation completed
     */
    async _updateCommitStatus({
        scmUri,
        sha,
        buildStatus,
        token,
        scmRepo,
        jobName,
        url,
        pipelineId,
        context,
        description
    }) {
        const lookupConfig = {
            scmUri,
            token
        };

        if (scmRepo) {
            lookupConfig.scmRepo = scmRepo;
        }

        const { owner, repo } = await this.lookupScmUri(lookupConfig);
        const statusTitle = context
            ? `Screwdriver/${pipelineId}/${context}`
            : `Screwdriver/${pipelineId}/${jobName.replace(/^PR-\d+/g, 'PR')}`; // (e.g. Screwdriver/12/PR:main)
        const params = {
            context: statusTitle,
            description: description || DESCRIPTION_MAP[buildStatus],
            repo,
            sha,
            state: STATE_MAP[buildStatus] || 'failure',
            owner,
            target_url: url
        };

        try {
            const status = await this.breaker.runCommand({
                action: 'createCommitStatus',
                token,
                params
            });

            return status ? status.data : undefined;
        } catch (err) {
            if (err.statusCode !== 422) {
                logger.error('Failed to updateCommitStatus: ', sanitizeError(err));
                throw err;
            }

            return undefined;
        }
    }

    /**
     * Fetch content of a file from github
     * @async  _getFile
     * @param  {Object}   config
     * @param  {String}   config.scmUri       The scmUri to get permissions on
     * @param  {String}   config.path         The file in the repo to fetch
     * @param  {String}   config.token        The token used to authenticate to the SCM
     * @param  {String}   [config.ref]        The reference to the SCM, either branch or sha
     * @param  {Object}   [config.scmRepo]    The SCM repository to look up
     * @return {Promise}                      Resolves to string containing contents of file
     */
    async _getFile({ scmUri, path, token, ref, scmRepo }) {
        return cacheBy({
            scope: 'getFile',
            params: {
                scmUri,
                path,
                ref: ref || null,
                scmRepoName: scmRepo ? scmRepo.name : null,
                token,
                isCheckoutPath: CHECKOUT_URL_REGEX.test(path)
            },
            fetcher: async () => {
                let fullPath = path;
                let owner;
                let repo;
                let branch;
                let rootDir;

                // If full path to a file is provided, e.g. git@github.com:screwdriver-cd/scm-github.git:path/to/a/file.yaml
                if (CHECKOUT_URL_REGEX.test(path)) {
                    ({ owner, repo, branch, rootDir } = getInfo(fullPath));
                    fullPath = rootDir;
                } else {
                    const lookupConfig = {
                        scmUri,
                        token
                    };

                    if (scmRepo) {
                        lookupConfig.scmRepo = scmRepo;
                    }

                    ({ owner, repo, branch, rootDir } = await this.lookupScmUri(lookupConfig));

                    // Reject explicit traversal sequences and confine the resolved path within
                    // rootDir when set. These are git paths, always '/'-separated, so use
                    // Path.posix.* regardless of the host OS.
                    const joined = rootDir ? Path.posix.join(rootDir, path) : path;

                    if (/(^|\/)\.\.(\/|$)/.test(joined)) {
                        throwError('Path traversal detected', 400);
                    }

                    if (rootDir) {
                        const base = `${Path.posix.normalize(rootDir.replace(/^\/+|\/+$/g, ''))}/`;
                        const normalized = Path.posix.normalize(joined);

                        if (!normalized.startsWith(base) && normalized !== base.slice(0, -1)) {
                            throwError('Path outside repository rootDir', 403);
                        }
                        fullPath = normalized;
                    } else {
                        fullPath = Path.posix.normalize(joined);
                    }
                }

                try {
                    const file = await this.breaker.runCommand({
                        action: 'getContent',
                        token,
                        params: {
                            owner,
                            repo,
                            path: fullPath,
                            ref: ref || branch || DEFAULT_BRANCH
                        }
                    });

                    if (file.data.type !== 'file') {
                        throwError(`Path (${fullPath}) does not point to file`);
                    }

                    return Buffer.from(file.data.content, file.data.encoding).toString();
                } catch (err) {
                    logger.error('Failed to getFile: ', sanitizeError(err));

                    if (err.statusCode === 404) {
                        // GitHub returns 404 both when the file genuinely doesn't exist and
                        // when the token can't see the repo at all (e.g. a transient auth
                        // failure) - the two are indistinguishable from getContent's response
                        // alone. Probe the repo itself before trusting "empty file": only
                        // when the repo is confirmed visible do we know this 404 really means
                        // "no screwdriver.yaml", rather than "couldn't read anything here".
                        try {
                            await this.breaker.runCommand({
                                action: 'get',
                                token,
                                params: { owner, repo }
                            });
                        } catch (repoErr) {
                            logger.error(
                                'Failed to confirm repo accessibility after getFile 404: ',
                                sanitizeError(repoErr)
                            );
                            throw err;
                        }

                        // Returns an empty file if there is no screwdriver.yaml
                        return '';
                    }

                    throw err;
                }
            }
        });
    }

    /**
     * Retrieve stats for the executor
     * @method stats
     * @param  {Response} Object          Object containing stats for the executor
     */
    stats() {
        const stats = this.breaker.stats();
        const scmContexts = this._getScmContexts();
        const scmContext = scmContexts[0];

        return {
            [scmContext]: stats
        };
    }

    /**
     * Get repo id and default branch of specific repo
     * @async  _getRepoInfo
     * @param  {Object}   scmInfo               The result of getScmInfo
     * @param  {String}   token                 The token used to authenticate to the SCM
     * @param  {String}   checkoutUrl           The checkoutUrl to parse
     * @return {Promise}                        Resolves an object with repo id and default branch
     */
    async _getRepoInfo(scmInfo, token, checkoutUrl) {
        return cacheBy({
            scope: 'getRepoInfo',
            params: {
                scmInfo,
                token
            },
            fetcher: async () => {
                try {
                    const repo = await this.breaker.runCommand({
                        action: 'get',
                        token,
                        params: scmInfo
                    });

                    return { repoId: repo.data.id, defaultBranch: repo.data.default_branch };
                } catch (err) {
                    if (err.statusCode === 404) {
                        throwError(`Cannot find repository ${checkoutUrl}`, 404);
                    }

                    logger.error('Failed to getRepoId: ', sanitizeError(err));
                    throw err;
                }
            }
        });
    }

    /**
     * Decorate the author based on the Github service
     * @async  _decorateAuthor
     * @param  {Object}        config
     * @param  {Object}        config.token    Service token to authenticate with Github
     * @param  {Object}        config.username Username to query more information for
     * @return {Promise}                       Resolves to decorated user object
     */
    async _decorateAuthor(config) {
        return cacheBy({
            scope: 'decorateAuthor',
            params: {
                username: config.username,
                token: config.token
            },
            fetcher: async () => {
                try {
                    const user = await this.breaker.runCommand({
                        action: 'getByUsername',
                        scopeType: 'users',
                        token: config.token,
                        params: { username: config.username }
                    });
                    const name = user.data.name || user.data.login;

                    return {
                        id: user.data.id.toString(),
                        avatar: user.data.avatar_url,
                        name,
                        username: user.data.login,
                        url: user.data.html_url
                    };
                } catch (err) {
                    logger.error('Failed to decorateAuthor: ', sanitizeError(err));
                    throw err;
                }
            }
        });
    }

    /**
     * Decorate the commit based on the repository
     * @async  _decorateCommit
     * @param  {Object}        config
     * @param  {Object}        config.scmUri     SCM URI the commit belongs to
     * @param  {Object}        config.sha        SHA to decorate data with
     * @param  {Object}        config.token      Service token to authenticate with Github
     * @param  {Object}        [config.scmRepo]  The SCM repo to look up
     * @return {Promise}                         Resolves to decorated commit object
     */
    async _decorateCommit(config) {
        return cacheBy({
            scope: 'decorateCommit',
            params: {
                scmUri: config.scmUri,
                sha: config.sha,
                scmRepoName: config.scmRepo ? config.scmRepo.name : null,
                token: config.token
            },
            fetcher: async () => {
                const lookupConfig = {
                    scmUri: config.scmUri,
                    token: config.token
                };

                if (config.scmRepo) {
                    lookupConfig.scmRepo = config.scmRepo;
                }

                const scmInfo = await this.lookupScmUri(lookupConfig);

                try {
                    const commit = await this.breaker.runCommand({
                        action: 'getCommit',
                        token: config.token,
                        params: {
                            owner: scmInfo.owner,
                            repo: scmInfo.repo,
                            ref: config.sha
                        }
                    });

                    const authorLogin = hoek.reach(commit, 'data.author.login');
                    const authorName = hoek.reach(commit, 'data.commit.author.name');
                    const committerLogin = hoek.reach(commit, 'data.committer.login');
                    const committerName = hoek.reach(commit, 'data.commit.committer.name');
                    let author = { ...DEFAULT_AUTHOR };
                    let committer = { ...DEFAULT_AUTHOR };

                    if (authorLogin) {
                        author = await this.decorateAuthor({
                            token: config.token,
                            username: authorLogin
                        });
                    } else if (authorName) {
                        author.name = authorName;
                    }

                    if (committerLogin) {
                        if (committerLogin === authorLogin) {
                            committer = author;
                        } else {
                            committer = await this.decorateAuthor({
                                token: config.token,
                                username: committerLogin
                            });
                        }
                    } else if (committerName) {
                        committer.name = committerName;
                    }

                    return {
                        author,
                        committer,
                        message: commit.data.commit.message,
                        url: commit.data.html_url
                    };
                } catch (err) {
                    logger.error('Failed to decorateCommit: ', sanitizeError(err));
                    throw err;
                }
            }
        });
    }

    /**
     * Decorate a given SCM URI with additional data to better display
     * related information. If a branch suffix is not provided, it will default
     * to the default branch
     * @async  _decorateUrl
     * @param  {Config}    config
     * @param  {String}    config.scmUri        The SCM URI the commit belongs to
     * @param  {Object}    [config.scmRepo]     The SCM repository to look up
     * @param  {String}    config.token         Service token to authenticate with Github
     * @return {Promise}                        Resolves to decorated url object
     */
    async _decorateUrl({ scmUri, scmRepo, token }) {
        const lookupConfig = {
            scmUri,
            token
        };

        if (scmRepo) {
            lookupConfig.scmRepo = scmRepo;
        }

        const { host, owner, repo, branch, rootDir, privateRepo } = await this.lookupScmUri(lookupConfig);

        const baseUrl = `${host}/${owner}/${repo}/tree/`;
        const encodedUrl = `https://${Path.join(
            baseUrl,
            encodeURIComponent(rootDir ? Path.join(branch, rootDir) : branch)
        )}`;

        return {
            branch,
            name: `${owner}/${repo}`,
            url: encodedUrl,
            rootDir: rootDir || '',
            private: privateRepo
        };
    }

    /**
     * Get the changed files from a Github event
     * @async  _getChangedFiles
     * @param  {Object}   config
     * @param  {String}   config.type               Can be 'pr' or 'repo'
     * @param  {Object}   [config.webhookConfig]    The webhook payload received from the SCM service.
     * @param  {String}   config.token              Service token to authenticate with Github
     * @param  {Object}   [config.scmRepo]          The SCM repo to look up
     * @param  {String}   [config.scmUri]           The scmUri to get PR info of
     * @param  {Integer}  [config.prNum]            The PR number
     * @return {Promise}                            Resolves to an array of filenames of the changed files
     */
    async _getChangedFiles({ type, webhookConfig, token, scmRepo, scmUri, prNum }) {
        if (type === 'pr') {
            try {
                await this.waitPrMergeability({ scmUri, token, scmRepo, prNum }, 0);

                const lookupConfig = {
                    scmUri,
                    token
                };

                if (scmRepo) {
                    lookupConfig.scmRepo = scmRepo;
                }
                const scmInfo = await this.lookupScmUri(lookupConfig);

                // Getting PR Info to check number of changed files
                const prInfo = await this.breaker.runCommand({
                    action: 'get',
                    scopeType: 'pulls',
                    token,
                    params: { owner: scmInfo.owner, repo: scmInfo.repo, pull_number: prNum }
                });

                const fileCount = prInfo.data.changed_files;

                let getFilesBreaker = this.breaker;

                if (fileCount > PR_FILES_PAGE_SIZE) {
                    const timeoutMultiplier = Math.ceil(fileCount / PR_FILES_PAGE_SIZE);

                    getFilesBreaker = this._createBreakerWithTimeout(timeoutMultiplier);
                }

                const files = await getFilesBreaker.runCommand({
                    scopeType: 'paginate',
                    route: 'GET /repos/:owner/:repo/pulls/:pull_number/files',
                    token,
                    params: {
                        owner: scmInfo.owner,
                        repo: scmInfo.repo,
                        pull_number: prNum,
                        per_page: PR_FILES_PAGE_SIZE
                    }
                });

                return files.map(file => file.filename);
            } catch (err) {
                logger.error('Failed to getChangedFiles: ', sanitizeError(err));

                return [];
            }
        }

        if (type === 'repo') {
            const options = { default: [] };
            const added = hoek.reach(webhookConfig, 'addedFiles', options);
            const modified = hoek.reach(webhookConfig, 'modifiedFiles', options);
            const removed = hoek.reach(webhookConfig, 'removedFiles', options);

            // Adding the arrays together and pruning duplicates
            return [...new Set([...added, ...modified, ...removed])];
        }

        return [];
    }

    /**
     * Given a SCM webhook payload & its associated headers, aggregate the
     * necessary data to execute a Screwdriver job with.
     * @async  _parseHook
     * @param  {Object}  payloadHeaders  The request headers associated with the
     *                                   webhook payload
     * @param  {String}  webhookPayload  The webhook payload received from the
     *                                   SCM service.
     * @return {Promise}                 A key-map of data related to the received
     *                                   payload
     */
    async _parseHook(payloadHeaders, webhookPayload) {
        const signature = payloadHeaders['x-hub-signature-256'] || payloadHeaders['x-hub-signature'];
        const type = payloadHeaders['x-github-event'];
        const hookId = payloadHeaders['x-github-delivery'];
        const scmContexts = this._getScmContexts();
        const scmContext = scmContexts[0];
        const commitAuthors = [];

        const checkoutSshHost = this.config.gheHost ? this.config.gheHost : 'github.com';

        if (!signature) {
            throwError('Missing webhook signature', 400);
        }

        // eslint-disable-next-line no-underscore-dangle
        if (!(await verify(this.config.secret, webhookPayload, signature))) {
            throwError('Invalid webhook signature', 400);
        }

        const parsedWebhookPayload = JSON.parse(webhookPayload);
        const { error: baseHookError } = BASE_HOOK_SCHEMA.validate(parsedWebhookPayload);

        if (baseHookError) {
            throwError(`Invalid webhook payload for event type "${type}": ${baseHookError.message}`, 400);
        }

        const checkoutUrl = hoek.reach(parsedWebhookPayload, 'repository.ssh_url');
        const commits = hoek.reach(parsedWebhookPayload, 'commits');
        const deleted = hoek.reach(parsedWebhookPayload, 'deleted');
        const regexMatchArray = checkoutUrl.match(CHECKOUT_URL_REGEX);

        if (!regexMatchArray || regexMatchArray[1] !== checkoutSshHost) {
            throwError(`Incorrect checkout SshHost: ${checkoutUrl}`, 400);
        }

        // additional check for github enterprise cloud hooks
        if (this.config.gheCloud) {
            const enterpriseSlug = hoek.reach(parsedWebhookPayload, 'enterprise.slug');

            if (this.config.gheCloudSlug !== enterpriseSlug) {
                throwError(`Skipping incorrect scm context for hook parsing, ${checkoutUrl}, ${scmContext}`, 400);
            }
        }

        const hookEventSchema = HOOK_EVENT_SCHEMAS[type];

        if (hookEventSchema) {
            const { error: hookError } = hookEventSchema.validate(parsedWebhookPayload);

            if (hookError) {
                throwError(`Invalid webhook payload for event type "${type}": ${hookError.message}`, 400);
            }
        }

        switch (type) {
            case 'pull_request': {
                let action = hoek.reach(parsedWebhookPayload, 'action');
                const prNum = hoek.reach(parsedWebhookPayload, 'pull_request.number');
                const prTitle = hoek.reach(parsedWebhookPayload, 'pull_request.title');
                const baseSource = hoek.reach(parsedWebhookPayload, 'pull_request.base.repo.id');
                const headSource = hoek.reach(parsedWebhookPayload, 'pull_request.head.repo.id');
                const prMerged = hoek.reach(parsedWebhookPayload, 'pull_request.merged');
                const prSource = baseSource === headSource ? 'branch' : 'fork';
                const ref = `pull/${prNum}/merge`;

                // Possible actions
                // "opened", "closed", "reopened", "synchronize",
                // "assigned", "unassigned", "labeled", "unlabeled", "edited"
                if (!['opened', 'reopened', 'synchronize', 'closed'].includes(action)) {
                    return null;
                }

                if (action === 'synchronize') {
                    action = 'synchronized';
                }

                return {
                    action,
                    branch: hoek.reach(parsedWebhookPayload, 'pull_request.base.ref'),
                    checkoutUrl,
                    prNum,
                    prTitle,
                    prRef: ref,
                    ref,
                    prSource,
                    sha: hoek.reach(parsedWebhookPayload, 'pull_request.head.sha'),
                    type: 'pr',
                    username: hoek.reach(parsedWebhookPayload, 'sender.login'),
                    hookId,
                    scmContext,
                    prMerged
                };
            }
            case 'push': {
                const ref = hoek.reach(parsedWebhookPayload, 'ref');

                // repository tag pushed
                if (ref.startsWith('refs/tags/')) {
                    return null;
                }

                if (Array.isArray(commits)) {
                    commits.forEach(commit => {
                        commitAuthors.push(commit.author.name);
                    });
                }

                if (deleted) {
                    return null;
                }

                return {
                    action: 'push',
                    branch: hoek.reach(parsedWebhookPayload, 'ref').replace(/^refs\/heads\//, ''),
                    checkoutUrl,
                    sha: hoek.reach(parsedWebhookPayload, 'after'),
                    type: 'repo',
                    username: hoek.reach(parsedWebhookPayload, 'sender.login'),
                    commitAuthors,
                    lastCommitMessage: hoek.reach(parsedWebhookPayload, 'head_commit.message') || '',
                    hookId,
                    scmContext,
                    ref: hoek.reach(parsedWebhookPayload, 'ref'),
                    addedFiles: hoek.reach(parsedWebhookPayload, 'head_commit.added', { default: [] }),
                    modifiedFiles: hoek.reach(parsedWebhookPayload, 'head_commit.modified', { default: [] }),
                    removedFiles: hoek.reach(parsedWebhookPayload, 'head_commit.removed', { default: [] })
                };
            }
            case 'release': {
                const action = hoek.reach(parsedWebhookPayload, 'action');

                if (!PERMITTED_RELEASE_EVENT.includes(action)) {
                    return null;
                }

                return {
                    action: 'release',
                    branch: hoek.reach(parsedWebhookPayload, 'repository.default_branch'),
                    checkoutUrl,
                    type: 'repo',
                    username: hoek.reach(parsedWebhookPayload, 'sender.login'),
                    hookId,
                    scmContext,
                    ref: hoek.reach(parsedWebhookPayload, 'release.tag_name'),
                    releaseId: hoek.reach(parsedWebhookPayload, 'release.id').toString(),
                    releaseName: hoek.reach(parsedWebhookPayload, 'release.name') || '',
                    releaseAuthor: hoek.reach(parsedWebhookPayload, 'release.author.login') || ''
                };
            }
            case 'create': {
                const refType = hoek.reach(parsedWebhookPayload, 'ref_type');

                if (refType !== 'tag') {
                    logger.info('%s event of %s is not available yet in scm-github plugin', type, refType);

                    return null;
                }

                return {
                    action: 'tag',
                    branch: hoek.reach(parsedWebhookPayload, 'repository.default_branch'),
                    checkoutUrl,
                    type: 'repo',
                    username: hoek.reach(parsedWebhookPayload, 'sender.login'),
                    hookId,
                    scmContext,
                    ref: hoek.reach(parsedWebhookPayload, 'ref')
                };
            }

            default:
                logger.info('%s event is not available yet in scm-github plugin', type);

                return null;
        }
    }

    /**
     * Parses a SCM URL into a Screwdriver-representable ID
     *
     * 'token' is required, since it is necessary to lookup the SCM ID by
     * communicating with said SCM service.
     * @async  _parseUrl
     * @param  {Object}     config
     * @param  {String}     config.checkoutUrl  The checkoutUrl to parse
     * @param  {String}     [config.rootDir]    The root directory
     * @param  {String}     config.token        The token used to authenticate to the SCM service
     * @return {Promise}                        Resolves to an ID of 'serviceName:repoId:branchName:rootDir'
     */
    async _parseUrl({ checkoutUrl, rootDir, token }) {
        const scmInfo = getInfo(checkoutUrl, rootDir);
        const { host, branch, rootDir: sourceDir } = scmInfo;
        const myHost = this.config.gheHost || 'github.com';

        if (host !== myHost) {
            throwError('This checkoutUrl is not supported for your current login host.', 400);
        }

        const { repoId, defaultBranch } = await this._getRepoInfo(scmInfo, token, checkoutUrl);
        const scmUri = `${host}:${repoId}:${branch || defaultBranch}`;

        return sourceDir ? `${scmUri}:${sourceDir}` : scmUri;
    }

    /**
     * Return a valid Bell configuration (for OAuth)
     * @async  _getBellConfiguration
     * @return {Promise}
     */
    async _getBellConfiguration() {
        const scmContexts = this._getScmContexts();
        const scmContext = scmContexts[0];
        const scope = ['admin:repo_hook', 'read:org', 'repo:status'];
        let cookie = this.config.gheHost ? `github-${this.config.gheHost}` : 'github-github.com';

        if (this.config.gheCloudCookie) {
            cookie = this.config.gheCloudCookie;
        }

        const bellConfig = {
            provider: 'github',
            cookie,
            clientId: this.config.oauthClientId,
            clientSecret: this.config.oauthClientSecret,
            scope: this.config.privateRepo === true ? scope.concat('repo') : scope,
            isSecure: this.config.https,
            forceHttps: this.config.https
        };

        if (this.config.gheHost) {
            bellConfig.config = {
                uri: `${this.config.gheProtocol}://${this.config.gheHost}`
            };
        }

        if (this.config.gheCloud) {
            const oauthScope = bellConfig.scope;

            bellConfig.scope = oauthScope.concat('read:enterprise', 'read:user');
        }

        return { [scmContext]: bellConfig };
    }

    /**
     * Resolve a pull request object based on the config
     * @async  _getPrInfo
     * @param  {Object}   config
     * @param  {Object}   [config.scmRepo]  The SCM repository to look up
     * @param  {String}   config.scmUri     The scmUri to get PR info of
     * @param  {String}   config.token      The token used to authenticate to the SCM
     * @param  {Object}    [config.scmRepo] The SCM repo to look up
     * @param  {Integer}  config.prNum      The PR number used to fetch the PR
     * @return {Promise}
     */
    async _getPrInfo(config) {
        const fetchPrInfo = async () => {
            const lookupConfig = {
                scmUri: config.scmUri,
                token: config.token
            };

            if (config.scmRepo) {
                lookupConfig.scmRepo = config.scmRepo;
            }

            try {
                const scmInfo = await this.lookupScmUri(lookupConfig);

                const pullRequestInfo = await this.breaker.runCommand({
                    action: 'get',
                    scopeType: 'pulls',
                    token: config.token,
                    params: {
                        pull_number: config.prNum,
                        owner: scmInfo.owner,
                        repo: scmInfo.repo
                    }
                });
                let prSource = 'fork';

                if (
                    pullRequestInfo.data.head.repo &&
                    pullRequestInfo.data.base.repo &&
                    pullRequestInfo.data.head.repo.id === pullRequestInfo.data.base.repo.id
                ) {
                    prSource = 'branch';
                }

                return {
                    name: `PR-${pullRequestInfo.data.number}`,
                    ref: `pull/${pullRequestInfo.data.number}/merge`,
                    sha: pullRequestInfo.data.head.sha,
                    prBranchName: pullRequestInfo.data.head.ref,
                    url: pullRequestInfo.data.html_url,
                    username: pullRequestInfo.data.user.login,
                    title: pullRequestInfo.data.title,
                    createTime: pullRequestInfo.data.created_at,
                    userProfile: pullRequestInfo.data.user.html_url,
                    baseBranch: pullRequestInfo.data.base.ref,
                    mergeable: pullRequestInfo.data.mergeable,
                    prSource
                };
            } catch (err) {
                logger.error('Failed to getPrInfo: ', sanitizeError(err));
                throw err;
            }
        };

        return cacheBy({
            scope: 'getPrInfo',
            params: {
                scmUri: config.scmUri,
                prNum: config.prNum,
                scmRepoName: config.scmRepo ? config.scmRepo.name : null,
                token: config.token
            },
            fetcher: fetchPrInfo,
            shouldCache: result => result.mergeable !== null && result.mergeable !== undefined
        });
    }

    /**
     * Add a PR comment
     * @async  _addPrComment
     * @param  {Object}     config
     * @param  {Array}      config.comments    The PR comments
     * @param  {Integer}    config.prNum       The PR number
     * @param  {String}     config.scmUri      The SCM URI
     * @param  {String}     config.token       Service token to authenticate with Github
     * @param  {Object}    [config.scmRepo]   The SCM repo to look up
     * @return {Promise}                       Resolves when complete
     */
    async _addPrComment({ comments, jobName, prNum, scmUri, token, scmRepo, pipelineId }) {
        const lookupConfig = {
            scmUri,
            token
        };

        if (scmRepo) {
            lookupConfig.scmRepo = scmRepo;
        }

        const scmInfo = await this.lookupScmUri(lookupConfig);
        const prComments = await this.prComments(scmInfo, prNum, token);
        const prCommentData = [];

        for (const comment of comments) {
            let botComment;

            if (prComments) {
                botComment = prComments.comments.find(
                    commentObj =>
                        commentObj.user.login === this.config.username &&
                        commentObj.body.split(/\n/)[0].match(PR_COMMENTS_REGEX) &&
                        commentObj.body.split(/\n/)[0].match(PR_COMMENTS_REGEX)[1] === pipelineId.toString() &&
                        commentObj.body.split(/\n/)[0].match(PR_COMMENTS_REGEX)[2] === jobName &&
                        (!comment.keyword ||
                            (commentObj.body.split(/\n/)[3].match(PR_COMMENTS_KEYWORD_REGEX) &&
                                commentObj.body.split(/\n/)[3].match(PR_COMMENTS_KEYWORD_REGEX)[1] === comment.keyword))
                );
            }

            if (botComment) {
                try {
                    const pullRequestComment = await this.editPrComment(botComment.id, scmInfo, comment.text);

                    prCommentData.push({
                        commentId: `${pullRequestComment.data.id}`,
                        createTime: `${pullRequestComment.data.created_at}`,
                        username: pullRequestComment.data.user.login
                    });
                } catch (err) {
                    logger.error('Failed to addPRComment: ', sanitizeError(err));
                }
            } else {
                try {
                    const pullRequestComment = await this.breaker.runCommand({
                        action: 'createComment',
                        scopeType: 'issues',
                        token: this.config.commentUserToken, // need to use a token with public_repo permissions
                        params: {
                            body: comment.text,
                            issue_number: prNum,
                            owner: scmInfo.owner,
                            repo: scmInfo.repo
                        }
                    });

                    prCommentData.push({
                        commentId: `${pullRequestComment.data.id}`,
                        createTime: `${pullRequestComment.data.created_at}`,
                        username: pullRequestComment.data.user.login
                    });
                } catch (err) {
                    logger.error('Failed to addPRComment: ', sanitizeError(err));
                }
            }
        }

        return prCommentData;
    }

    /**
     * Get an array of scm context (e.g. github:github.com)
     * @method _getScmContexts
     * @return {Array}          Array of scm contexts
     */
    _getScmContexts() {
        let contextName = this.config.gheHost ? [`github:${this.config.gheHost}`] : ['github:github.com'];

        if (this.config.gheCloudContext) {
            contextName = [this.config.gheCloudContext];
        }

        return contextName;
    }

    /**
     * Determine if an scm module can handle the received webhook
     * @async  _canHandleWebhook
     * @param  {Object}    headers    The request headers associated with the webhook payload
     * @param  {String}    payload    The webhook payload received from the SCM service
     * @return {Promise}              Resolves a boolean denoting whether scm module supports webhook
     */
    async _canHandleWebhook(headers, payload) {
        try {
            await this._parseHook(headers, payload);

            return true;
        } catch (err) {
            logger.error('Failed to run canHandleWebhook', sanitizeError(err));

            return false;
        }
    }

    /**
     * Look up a branches from a repo
     * @async  _findBranches
     * @param  {Object}     config
     * @param  {Object}     config.scmInfo      Data about repo
     * @param  {String}     config.token        Admin token for repo
     * @param  {Number}     config.page         Pagination: page number to search next
     * @return {Promise}                        Resolves to a list of branches
     */
    async _findBranches(config) {
        try {
            let branches = await this.breaker.runCommand({
                action: 'listBranches',
                token: config.token,
                params: {
                    owner: config.scmInfo.owner,
                    repo: config.scmInfo.repo,
                    page: config.page,
                    per_page: BRANCH_PAGE_SIZE
                }
            });

            branches = branches.data;

            if (branches.length === BRANCH_PAGE_SIZE) {
                config.page += 1;
                const nextPageBranches = await this._findBranches(config);

                branches = branches.concat(nextPageBranches);
            }

            return branches.map(branch => ({ name: hoek.reach(branch, 'name') }));
        } catch (err) {
            logger.error('Failed to findBranches: ', sanitizeError(err));
            throw err;
        }
    }

    /**
     * Get branch list from the Github repository
     * @async  _getBranchList
     * @param  {Object}     config
     * @param  {String}     config.scmUri      The SCM URI to get branch list
     * @param  {String}     config.token       Service token to authenticate with Github
     * @param  {Object}    [config.scmRepo]   The SCM repo to look up
     * @return {Promise}                       Resolves when complete
     */
    async _getBranchList(config) {
        const lookupConfig = {
            scmUri: config.scmUri,
            token: config.token
        };

        if (config.scmRepo) {
            lookupConfig.scmRepo = config.scmRepo;
        }

        const scmInfo = await this.lookupScmUri(lookupConfig);

        return this._findBranches({
            scmInfo,
            page: 1,
            token: config.token
        }).catch(err => {
            logger.error('Failed to getBranchList: ', sanitizeError(err));
            throw err;
        });
    }

    /**
     * Open a pull request on the repository with given file change
     *
     * @method _openPr
     * @param  {Object}     config                  Configuration
     * @param  {String}     config.checkoutUrl      Checkout url to the repo
     * @param  {String}     config.token            Service token to authenticate with the SCM service
     * @param  {String}     config.files            Files to open pull request with
     * @param  {String}     config.title            Pull request title
     * @param  {String}     config.message          Pull request message
     * @param  {String}     [config.scmContext]     The scm context name
     * @return {Promise}                            Resolves when operation completed without failure
     */
    async _openPr(config) {
        const { checkoutUrl, token, files, title, message } = config;
        const [, , owner, repo, branch] = checkoutUrl.match(CHECKOUT_URL_REGEX);
        const newBranch = title.replace(/ /g, '_');

        return this.breaker
            .runCommand({
                action: 'getBranch',
                scopeType: 'repos',
                token,
                params: {
                    owner,
                    repo,
                    branch: branch.slice(1)
                }
            })
            .then(baseBranch =>
                this.breaker.runCommand({
                    action: 'createRef',
                    scopeType: 'git',
                    token,
                    params: {
                        owner,
                        repo,
                        ref: `refs/heads/${newBranch}`,
                        sha: baseBranch.data.commit.sha
                    }
                })
            )
            .then(() =>
                Promise.all(
                    files.map(file =>
                        this.breaker.runCommand({
                            action: 'createOrUpdateFileContents',
                            scopeType: 'repos',
                            token,
                            params: {
                                owner,
                                repo,
                                path: file.name,
                                branch: newBranch,
                                message,
                                content: Buffer.from(file.content).toString('base64')
                            }
                        })
                    )
                )
            )
            .then(() =>
                this.breaker.runCommand({
                    action: 'create',
                    scopeType: 'pulls',
                    token,
                    params: {
                        owner,
                        repo,
                        title,
                        head: `${owner}:${newBranch}`,
                        base: branch.slice(1)
                    }
                })
            )
            .catch(err => {
                logger.error('Failed to openPr: ', sanitizeError(err));
                throw err;
            });
    }

    /**
     * Returns if a user is an enterprise user
     * @param {Object} config  The configuration object
     * @param {String} config.token  The token used to authenticate to the SCM
     * @param {String} config.login  The login of the Github user
     * @returns Boolean
     */
    async _isEnterpriseUser(config) {
        if (!this.scmGithubGQL) {
            return false;
        }

        config.slug = this.config.gheCloudSlug;

        const user = await this.scmGithubGQL.getEnterpriseUserAccount(config);

        return !!user && user.type === ENTERPRISE_USER;
    }
}

module.exports = GithubScm;
module.exports.sanitizeError = sanitizeError;
