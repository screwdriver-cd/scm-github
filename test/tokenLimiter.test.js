'use strict';

const { assert } = require('chai');
const { withTokenLimit, getTrackedTokenCount } = require('../tokenLimiter');

/**
 * Create a promise with its resolve and reject exposed
 * @returns {Object} { promise, resolve, reject }
 */
function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
    });

    return { promise, resolve, reject };
}

describe('tokenLimiter', () => {
    it('runs at most maxConcurrency tasks at once for one token', async () => {
        let inFlight = 0;
        let maxInFlight = 0;
        const task = async () => {
            inFlight += 1;
            maxInFlight = Math.max(maxInFlight, inFlight);
            await new Promise(resolve => {
                setImmediate(resolve);
            });
            inFlight -= 1;

            return 'done';
        };

        const results = await Promise.all(Array.from({ length: 25 }, () => withTokenLimit('tokenA', 10, task)));

        assert.equal(maxInFlight, 10);
        assert.lengthOf(results, 25);
        assert.isTrue(results.every(result => result === 'done'));
        assert.equal(getTrackedTokenCount(), 0);
    });

    it('limits each token separately', async () => {
        const gates = [deferred(), deferred()];
        let started = 0;
        const task = gate => () => {
            started += 1;

            return gate.promise;
        };

        const runs = [
            withTokenLimit('tokenA', 1, task(gates[0])),
            withTokenLimit('tokenB', 1, task(gates[1])),
            withTokenLimit('tokenA', 1, () => {
                started += 1;

                return Promise.resolve();
            })
        ];

        await new Promise(resolve => {
            setImmediate(resolve);
        });

        // tokenA's second task waits, tokenB's task is not blocked by tokenA
        assert.equal(started, 2);
        assert.equal(getTrackedTokenCount(), 2);

        gates.forEach(gate => gate.resolve());
        await Promise.all(runs);

        assert.equal(started, 3);
        assert.equal(getTrackedTokenCount(), 0);
    });

    it('releases the slot when a task fails', async () => {
        const testError = new Error('secondary rate limit');

        try {
            await withTokenLimit('tokenA', 1, () => Promise.reject(testError));
            assert.fail('should not get here');
        } catch (err) {
            assert.equal(err, testError);
        }

        const result = await withTokenLimit('tokenA', 1, () => Promise.resolve('next'));

        assert.equal(result, 'next');
        assert.equal(getTrackedTokenCount(), 0);
    });
});
