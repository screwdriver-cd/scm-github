'use strict';

const { createHash } = require('crypto');

// One entry per token with requests in flight; removed when the token goes idle
const limiters = new Map();

/**
 * Build the limiter key for a token. Hashing keeps raw tokens out of the map keys.
 * @param {String} [token] GitHub token
 * @returns {String} Limiter key
 */
function getLimiterKey(token) {
    return token ? createHash('sha256').update(token).digest('hex') : 'anonymous';
}

/**
 * Run a task once fewer than maxConcurrency tasks are in flight for the same token.
 * GitHub's secondary rate limit counts concurrent requests per user, so a burst of calls
 * with one token (e.g. syncing hundreds of pull requests) is queued here instead of sent at once.
 * @param {String}   token          GitHub token the task uses
 * @param {Number}   maxConcurrency Maximum tasks in flight for this token
 * @param {Function} task           Function returning a promise
 * @returns {Promise<*>} Resolves or rejects with the task's result
 */
async function withTokenLimit(token, maxConcurrency, task) {
    const key = getLimiterKey(token);
    let limiter = limiters.get(key);

    if (!limiter) {
        limiter = { active: 0, queue: [] };
        limiters.set(key, limiter);
    }

    if (limiter.active < maxConcurrency) {
        limiter.active += 1;
    } else {
        // Wait for a finishing task to hand over its slot
        await new Promise(resolve => {
            limiter.queue.push(resolve);
        });
    }

    try {
        return await task();
    } finally {
        const next = limiter.queue.shift();

        if (next) {
            next();
        } else {
            limiter.active -= 1;

            if (limiter.active === 0) {
                limiters.delete(key);
            }
        }
    }
}

/**
 * Number of tokens with tasks in flight or queued
 * @returns {Number}
 */
function getTrackedTokenCount() {
    return limiters.size;
}

module.exports = { withTokenLimit, getTrackedTokenCount };
