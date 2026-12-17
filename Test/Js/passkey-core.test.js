/**
 * Copyright © Mage-OS. All rights reserved.
 * See LICENSE.txt for license details.
 */

const {test, beforeEach} = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const corePath = path.join(__dirname, '../../view/base/web/js/passkey-core.js');
let started;

function loadCore() {
    delete require.cache[require.resolve(corePath)];

    return require(corePath).passkeyCore;
}

function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
    });

    return {promise, resolve, reject};
}

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

beforeEach(() => {
    started = [];
    const fake = (options) => {
        const request = deferred();

        started.push({options, request});

        return request.promise;
    };

    Object.defineProperty(globalThis, 'navigator', {
        value: {credentials: {get: fake, create: fake}},
        configurable: true,
        writable: true
    });
});

test('a retry waits for the previous request to settle', async () => {
    const core = loadCore();
    const first = core.getCredential({});

    await tick();
    assert.strictEqual(started.length, 1);

    // The caller gave up (timeout or abort); the browser has not released the request yet.
    first.catch(() => {});
    const retry = core.getCredential({});

    await tick(200);
    assert.strictEqual(started.length, 1, 'retry must not overlap the pending request');

    started[0].request.reject(new Error('AbortError'));
    await tick();
    assert.strictEqual(started.length, 2);

    started[1].request.resolve('credential');
    assert.strictEqual(await retry, 'credential');
});

test('a registration retry waits too', async () => {
    const core = loadCore();

    core.createCredential({}).catch(() => {});
    await tick();
    const retry = core.createCredential({});

    await tick(200);
    assert.strictEqual(started.length, 1);

    started[0].request.reject(new Error('AbortError'));
    await tick();
    assert.strictEqual(started.length, 2);

    started[1].request.resolve('credential');
    assert.strictEqual(await retry, 'credential');
});

test('a retry starts after the cap when the previous request never settles', async () => {
    const core = loadCore();

    core.getCredential({}).catch(() => {});
    await tick();
    const retry = core.getCredential({});

    await tick(1100);
    assert.strictEqual(started.length, 2);

    started[0].request.reject(new Error('AbortError'));
    started[1].request.resolve('credential');
    assert.strictEqual(await retry, 'credential');
});

test('a first request starts at once', async () => {
    const core = loadCore();
    const request = core.getCredential({});

    await tick();
    assert.strictEqual(started.length, 1);

    started[0].request.resolve('credential');
    assert.strictEqual(await request, 'credential');
});
