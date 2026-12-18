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

/* The 4-minute autofill refresh timers still set: one left behind re-arms autofill later. */
const refreshTimers = new Set();
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;

globalThis.setTimeout = (callback, ms, ...args) => {
    const timer = realSetTimeout(callback, ms, ...args);

    if (ms === 4 * 60000) {
        refreshTimers.add(timer);
    }

    return timer;
};
globalThis.clearTimeout = (timer) => {
    refreshTimers.delete(timer);

    return realClearTimeout(timer);
};

const OPTIONS = {challenge: 'AAAA', rpId: 'example.com', userVerification: 'preferred', challengeToken: 't'};
const FORM_WITH_EMAIL = {querySelector: () => ({})};

/**
 * A login page for autofill: the browser supports conditional mediation and
 * fetch answers only when the test says so.
 */
function conditionalPage() {
    const listeners = {};
    const fetches = [];

    globalThis.window = globalThis;
    globalThis.isSecureContext = true;
    globalThis.PublicKeyCredential = {isConditionalMediationAvailable: () => Promise.resolve(true)};
    globalThis.document = {
        hidden: false,
        querySelectorAll: () => [],
        getElementById: () => null,
        addEventListener: (type, listener) => {
            (listeners[type] = listeners[type] || []).push(listener);
        },
        removeEventListener: () => {}
    };
    globalThis.fetch = (url, init) => {
        const answer = deferred();
        const call = {url, aborted: false, answer};

        init.signal.addEventListener('abort', () => {
            const error = new Error('aborted');

            error.name = 'AbortError';
            call.aborted = true;
            answer.reject(error);
        });
        fetches.push(call);

        return answer.promise;
    };

    return {
        fetches,
        respond: (call, status, data) => call.answer.resolve({status, json: () => Promise.resolve(data)}),
        submit: (form) => (listeners.submit || []).forEach((listener) => listener({target: form}))
    };
}

const CONFIG = {optionsUrl: '/passkey/authentication/options/', verifyUrl: '/passkey/authentication/verify/'};

test('sending the login form aborts a pending options call and never re-arms autofill', async () => {
    const page = conditionalPage();
    const core = loadCore();

    await core.startConditional(CONFIG);
    assert.strictEqual(page.fetches.length, 1);

    // The answer would carry the old session's cookie after the sign-in started a new one.
    page.submit(FORM_WITH_EMAIL);
    assert.strictEqual(page.fetches[0].aborted, true);

    await tick(50);
    assert.strictEqual(page.fetches.length, 1);
    assert.strictEqual(started.length, 0);
});

test('sending the login form ends a pending autofill request', async () => {
    const page = conditionalPage();
    const core = loadCore();

    await core.startConditional(CONFIG);
    page.respond(page.fetches[0], 200, OPTIONS);
    await tick();
    assert.strictEqual(started.length, 1);

    page.submit(FORM_WITH_EMAIL);
    assert.strictEqual(started[0].options.signal.aborted, true);
    started[0].request.reject(Object.assign(new Error('aborted'), {name: 'AbortError'}));

    await tick(50);
    assert.strictEqual(page.fetches.length, 1);
});

test('a failed options call is not repeated', async () => {
    const page = conditionalPage();
    const core = loadCore();

    await core.startConditional(CONFIG);
    page.respond(page.fetches[0], 400, {errors: true, message: 'Too many passkey requests. Please try again later.'});

    await tick(50);
    assert.strictEqual(page.fetches.length, 1);
    assert.strictEqual(started.length, 0);
});

test('autofill the browser refuses at once is not asked for again', async () => {
    const page = conditionalPage();
    const core = loadCore();

    await core.startConditional(CONFIG);
    page.respond(page.fetches[0], 200, OPTIONS);
    await tick();
    assert.strictEqual(started.length, 1);

    // Headless Chromium, or no passkey provider: the request ends without the user.
    started[0].request.reject(Object.assign(new Error('not allowed'), {name: 'NotAllowedError'}));

    await tick(50);
    assert.strictEqual(page.fetches.length, 1);
    // Not later either: the 4-minute refresh of the ended request is cleared.
    assert.strictEqual(refreshTimers.size, 0);
});

test('autofill the browser ended after offering it is re-armed', async () => {
    const page = conditionalPage();
    const core = loadCore();
    const now = Date.now;

    await core.startConditional(CONFIG);
    page.respond(page.fetches[0], 200, OPTIONS);
    await tick();

    Date.now = () => now() + 2000;
    try {
        started[0].request.reject(Object.assign(new Error('not allowed'), {name: 'NotAllowedError'}));
        await tick(50);
    } finally {
        Date.now = now;
    }
    assert.strictEqual(page.fetches.length, 2);
    core.cancelConditional();
});

test('a passkey the user picked that fails to verify re-arms autofill', async () => {
    const page = conditionalPage();
    const core = loadCore();
    const errors = [];

    await core.startConditional(Object.assign({onError: (error) => errors.push(error)}, CONFIG));
    page.respond(page.fetches[0], 200, OPTIONS);
    await tick();

    started[0].request.resolve({
        id: 'cred',
        rawId: new ArrayBuffer(4),
        type: 'public-key',
        response: {
            clientDataJSON: new ArrayBuffer(4),
            authenticatorData: new ArrayBuffer(4),
            signature: new ArrayBuffer(4),
            userHandle: null
        }
    });
    await tick();
    assert.strictEqual(page.fetches.length, 2);
    page.respond(page.fetches[1], 400, {errors: true, message: 'Passkey verification failed.'});

    await tick(50);
    assert.strictEqual(errors.length, 1);
    assert.strictEqual(page.fetches.length, 3);
    core.cancelConditional();
});
