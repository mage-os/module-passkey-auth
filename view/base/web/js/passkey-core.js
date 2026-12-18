/**
 * Copyright © Mage-OS. All rights reserved.
 * See LICENSE.txt for license details.
 */

(function (root, factory) {
    if (typeof define === 'function' && define.amd) {
        define([], factory);
    } else {
        root.passkeyCore = factory();
    }
}(typeof self !== 'undefined' ? self : this, function () {
    var ENROLLMENT_DISMISSED_AT_KEY = 'passkey_enrollment_dismissed_at',
        ENROLLMENT_DISMISS_COUNT_KEY = 'passkey_enrollment_dismiss_count',
        ENROLLMENT_COOLDOWN_MS = 30 * 86400000,
        ENROLLMENT_MAX_DISMISSALS = 3,
        // Re-issue the autofill challenge before the server's 5-minute TTL runs out
        CONDITIONAL_REFRESH_MS = 4 * 60000,
        // The server's challenge lifetime: a ceremony still running after it can't verify
        CEREMONY_TIMEOUT_MS = 5 * 60000,
        REQUEST_TIMEOUT_MS = 30000,
        // Verify calls are not idempotent, so give a slow success time to arrive
        VERIFY_TIMEOUT_MS = 120000,
        // Cap on waiting for an aborted WebAuthn request to settle before starting another
        ABORT_SETTLE_CAP_MS = 1000,
        // An autofill request the browser ends sooner than this was never offered (no
        // passkey provider, headless browser): asking again only repeats the refusal
        CONDITIONAL_MIN_LIFETIME_MS = 1000,
        conditional = null,
        submitListening = false,
        // Set while a modal ceremony runs, so autofill is not re-armed underneath it
        conditionalSuspended = false,
        suspensions = 0,
        modalPending = null,
        webauthnFieldSelectors = null,
        translations = null;

    /**
     * Translations rendered by templates/i18n.phtml on Luma and Hyvä. Only
     * phrases that differ from English are sent, so the block may be absent.
     */
    function readTranslations() {
        var el = document.getElementById('mageos-passkey-i18n');

        try {
            return el ? JSON.parse(el.textContent) || {} : {};
        } catch (e) {
            return {};
        }
    }

    /**
     * Add the "webauthn" autofill token. It must follow an autofill field
     * name, so "off"/"on" (as on Luma's login form when autocomplete is
     * disabled) are replaced rather than prefixed.
     */
    function markWebauthnField(el) {
        var tokens = (el.getAttribute('autocomplete') || '').split(/\s+/).filter(function (token) {
                return token && token !== 'off' && token !== 'on' && token !== 'webauthn';
            }),
            value;

        if (!tokens.length) {
            tokens.push('username');
        }
        value = tokens.concat('webauthn').join(' ');

        if (el.getAttribute('autocomplete') !== value) {
            el.setAttribute('autocomplete', value);
        }
    }

    function namedError(name) {
        var error = new Error('');

        error.name = name;

        return error;
    }

    /**
     * Resolve once pending has settled, or after a short cap. Safari can hang
     * a WebAuthn request started before an aborted one is released.
     */
    function settled(pending) {
        if (!pending) {
            return Promise.resolve();
        }

        return new Promise(function (resolve) {
            setTimeout(resolve, ABORT_SETTLE_CAP_MS);
            pending.then(resolve, resolve);
        });
    }

    function trackModal(request) {
        modalPending = request;
        request.then(function () {}, function () {}).then(function () {
            if (modalPending === request) {
                modalPending = null;
            }
        });

        return request;
    }

    /**
     * Start a modal request once the previous one has settled (or after a
     * short cap): a retry right after a timeout must not overlap the
     * aborted request.
     */
    function startModal(start) {
        return settled(modalPending).then(function () {
            return trackModal(start());
        });
    }

    /**
     * Abort the autofill request and resolve once its pending get() has settled.
     */
    function stopConditional() {
        if (!conditional) {
            return Promise.resolve();
        }
        clearTimeout(conditional.refreshTimer);
        if (conditional.controller) {
            conditional.controller.abort();
            conditional.controller = null;
        }

        return settled(conditional.pending);
    }

    return {
        REQUEST_TIMEOUT_MS: REQUEST_TIMEOUT_MS,
        VERIFY_TIMEOUT_MS: VERIFY_TIMEOUT_MS,

        /**
         * Translate a message without mage/translate, which Hyvä doesn't load.
         * Falls back to the English text. %1, %2... are replaced by the
         * extra arguments. Read on first use, as the block can follow this
         * script.
         */
        t: function (text) {
            var args = arguments,
                phrase;

            if (translations === null) {
                translations = readTranslations();
            }
            phrase = typeof translations[text] === 'string' ? translations[text] : text;

            return phrase.replace(/%(\d+)/g, function (match, index) {
                return args[index] !== undefined ? String(args[index]) : match;
            });
        },

        /**
         * Default selectors for the sign-in email field.
         */
        EMAIL_SELECTORS: 'input#email, input[name="login[username]"]',

        /**
         * Check if WebAuthn API is present (requires secure context).
         */
        isAvailable: function () {
            return window.isSecureContext
                && typeof window.PublicKeyCredential !== 'undefined';
        },

        /**
         * Check if the browser can offer passkeys through the autofill
         * dropdown (WebAuthn conditional mediation). Resolves to a boolean.
         */
        isConditionalMediationAvailable: function () {
            if (!this.isAvailable()
                || typeof window.PublicKeyCredential.isConditionalMediationAvailable !== 'function'
            ) {
                return Promise.resolve(false);
            }

            return window.PublicKeyCredential.isConditionalMediationAvailable()
                .catch(function () {
                    return false;
                });
        },

        /**
         * POST a JSON body to a storefront endpoint and resolve with the JSON
         * reply. Rejects with the server's message (or fallbackMessage) when
         * the reply carries errors; the error's status is the HTTP status.
         * timeoutMs defaults to REQUEST_TIMEOUT_MS; pass VERIFY_TIMEOUT_MS for verify calls.
         * signal, when given, aborts the request too (it then rejects with an AbortError).
         */
        postJson: function (url, body, fallbackMessage, timeoutMs, signal) {
            var controller = new AbortController();

            if (signal) {
                if (signal.aborted) {
                    controller.abort();
                } else {
                    signal.addEventListener('abort', function () {
                        controller.abort();
                    }, {once: true});
                }
            }

            return this.withTimeout(fetch(url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Requested-With': 'XMLHttpRequest'
                },
                body: JSON.stringify(body),
                credentials: 'same-origin',
                signal: controller.signal
            }).then(function (response) {
                return response.json().then(function (data) {
                    var error;

                    if (data.errors) {
                        error = new Error(data.message || fallbackMessage || '');
                        error.status = response.status;
                        throw error;
                    }

                    return data;
                });
            }), timeoutMs || REQUEST_TIMEOUT_MS, controller);
        },

        /**
         * Settle like promise, or reject with a TimeoutError after ms and
         * then abort controller. Rejecting first keeps the AbortError from
         * surfacing as the reason.
         */
        withTimeout: function (promise, ms, controller) {
            return new Promise(function (resolve, reject) {
                var timer = setTimeout(function () {
                    reject(namedError('TimeoutError'));
                    if (controller) {
                        controller.abort();
                    }
                }, ms);

                promise.then(function (value) {
                    clearTimeout(timer);
                    resolve(value);
                }, function (error) {
                    clearTimeout(timer);
                    reject(error);
                });
            });
        },

        /**
         * Whether a ceremony step was given up on because it never settled.
         */
        isTimeout: function (error) {
            return !!error && error.name === 'TimeoutError';
        },

        /**
         * navigator.credentials.get() for a modal ceremony, rejected with a
         * TimeoutError (and aborted) if it is still running when the
         * challenge expires.
         */
        getCredential: function (requestOptions) {
            var controller = new AbortController();

            requestOptions.signal = controller.signal;

            return this.withTimeout(
                startModal(function () {
                    return navigator.credentials.get(requestOptions);
                }),
                CEREMONY_TIMEOUT_MS,
                controller
            );
        },

        /**
         * navigator.credentials.create() with the same timeout as getCredential().
         */
        createCredential: function (creationOptions) {
            var controller = new AbortController();

            creationOptions.signal = controller.signal;

            return this.withTimeout(
                startModal(function () {
                    return navigator.credentials.create(creationOptions);
                }),
                CEREMONY_TIMEOUT_MS,
                controller
            );
        },

        /**
         * Tell the browser which of the user's passkeys the server still
         * accepts, so it can hide or remove the others. No-op when unsupported.
         */
        signalAcceptedCredentials: function (rpId, userHandle, credentialIds) {
            var api = window.PublicKeyCredential;

            if (!rpId || !userHandle || !api || typeof api.signalAllAcceptedCredentials !== 'function') {
                return;
            }
            try {
                api.signalAllAcceptedCredentials({
                    rpId: rpId,
                    userId: userHandle,
                    allAcceptedCredentialIds: credentialIds
                }).catch(function () {});
            } catch (e) {
                // Best effort only
            }
        },

        /**
         * Whether a failed request's message came from our server, which
         * only sends customer-safe text. postJson() sets status only on server
         * replies, so browser errors (cancelled, network) get a generic message.
         */
        hasCustomerMessage: function (error) {
            return !!error && error.status !== undefined;
        },

        /**
         * After a successful sign-in, go to the verify reply's redirect_url
         * (the page password sign-in would land on), or reload.
         */
        completeSignIn: function (result) {
            var url = result && typeof result.redirect_url === 'string' ? result.redirect_url : '',
                here = window.location.href.split('#')[0],
                target = null;

            if (url) {
                try {
                    target = new URL(url, here);
                } catch (e) {
                    target = null;
                }
            }

            // Same page (or only a new #fragment): assign() would not reload.
            if (target
                && (target.protocol === 'https:' || target.protocol === 'http:')
                && target.href.split('#')[0] !== here
            ) {
                window.location.assign(target.href);
            } else {
                window.location.reload();
            }
        },

        /**
         * Advertise passkey support to the browser's autofill on the email
         * fields. Fields rendered later (e.g. the checkout authentication
         * popup) are marked on first focus.
         */
        markWebauthnFields: function (selectors) {
            Array.prototype.forEach.call(document.querySelectorAll(selectors), markWebauthnField);

            if (webauthnFieldSelectors === null) {
                document.addEventListener('focusin', function (event) {
                    if (event.target.matches && event.target.matches(webauthnFieldSelectors)) {
                        markWebauthnField(event.target);
                    }
                });
            }
            webauthnFieldSelectors = selectors;
        },

        /**
         * Arm passkey autofill (WebAuthn conditional mediation): a pending
         * navigator.credentials.get() lets the browser offer saved passkeys in
         * the email field's autofill dropdown. No-op when unsupported.
         *
         * config: {optionsUrl, verifyUrl, selectors?, onError?, onSuccess?}
         * onSuccess receives the verify reply; it defaults to completeSignIn().
         */
        startConditional: function (config) {
            var self = this;

            if (!config.optionsUrl || !config.verifyUrl) {
                return Promise.resolve();
            }

            return this.isConditionalMediationAvailable().then(function (available) {
                if (!available) {
                    return;
                }
                conditional = {config: config, restartsLeft: 3, controller: null, pending: null};
                self.markWebauthnFields(config.selectors || self.EMAIL_SELECTORS);
                self.cancelConditionalOnSubmit();
                self.armConditional();
            });
        },

        /**
         * Turn autofill off for good: abort the pending request, its options
         * call included, and never re-arm it on this page.
         */
        cancelConditional: function () {
            var stopped = stopConditional();

            conditional = null;

            return stopped;
        },

        /**
         * Cancel autofill when a form with an autofill field is sent (password
         * sign-in, checkout email step). The options call answers with the
         * session cookie of the page that asked; an answer that arrives after
         * the sign-in has started a new session puts the old one back, and the
         * customer lands signed out. Capture phase: it runs before the form's
         * own handlers, which may stop the event.
         */
        cancelConditionalOnSubmit: function () {
            var self = this;

            if (submitListening) {
                return;
            }
            submitListening = true;
            document.addEventListener('submit', function (event) {
                var form = event.target;

                if (conditional && webauthnFieldSelectors && form && form.querySelector
                    && form.querySelector(webauthnFieldSelectors)
                ) {
                    self.cancelConditional();
                }
            }, true);
        },

        /**
         * Cancel the pending autofill request before a modal ceremony:
         * browsers allow only one active WebAuthn request. Resolves once the
         * aborted request has settled, or after a short cap. Autofill stays
         * off until restartConditional().
         */
        abortConditional: function () {
            conditionalSuspended = true;
            suspensions++;

            return stopConditional();
        },

        /**
         * Re-arm autofill, e.g. after a modal ceremony failed, once the modal
         * request has settled (or after a short cap). No-op unless
         * startConditional() armed it, or if another ceremony began meanwhile.
         */
        restartConditional: function () {
            var self = this,
                suspension = suspensions;

            return settled(modalPending).then(function () {
                if (suspension !== suspensions) {
                    return;
                }
                conditionalSuspended = false;
                self.armConditional();
            });
        },

        /**
         * Issue a fresh autofill request, unless a modal ceremony suspended it.
         */
        armConditional: function () {
            var self = this,
                picked = false,
                offered = false,
                optionsFailed = false,
                armedAt = null,
                config,
                released,
                controller;

            if (!conditional || conditionalSuspended) {
                return;
            }

            config = conditional.config;
            released = stopConditional();
            controller = conditional.controller = new AbortController();

            Promise.all([
                // Aborted with the autofill request: a late answer must not land after a sign-in
                this.postJson(config.optionsUrl, {}, '', REQUEST_TIMEOUT_MS, controller.signal)
                    .catch(function (err) {
                        optionsFailed = true;
                        throw err;
                    }),
                released
            ]).then(function (values) {
                var options = values[0],
                    request = self.prepareRequestOptions(options),
                    pending;

                if (controller.signal.aborted) {
                    throw namedError('AbortError');
                }

                // The browser keeps the request open for as long as the page;
                // swap in a fresh challenge before the server expires this one.
                delete request.publicKey.timeout;
                conditional.refreshTimer = setTimeout(function () {
                    self.refreshConditional(controller);
                }, CONDITIONAL_REFRESH_MS);
                request.mediation = 'conditional';
                request.signal = controller.signal;

                armedAt = Date.now();
                pending = conditional.pending = navigator.credentials.get(request);
                pending.then(function () {}, function () {}).then(function () {
                    if (conditional && conditional.pending === pending) {
                        conditional.pending = null;
                    }
                });

                return pending.then(function (credential) {
                    if (!credential) {
                        throw new Error('cancelled');
                    }
                    picked = true;

                    return self.postJson(config.verifyUrl, {
                        challengeToken: options.challengeToken,
                        credential: self.serializeAssertionResponse(credential)
                    }, '', VERIFY_TIMEOUT_MS);
                });
            }).then(function (result) {
                if (typeof config.onSuccess === 'function') {
                    config.onSuccess(result);
                } else {
                    self.completeSignIn(result);
                }
            }).catch(function (err) {
                // Aborting is the expected path when the user signs in another
                // way or we hand off to a modal ceremony.
                // Aborted, or superseded by a newer request that must not be
                // cancelled by this one's late failure.
                // Cancelled for good (the form was sent) counts as aborted too.
                if ((err && err.name === 'AbortError') || !conditional || controller !== conditional.controller) {
                    return;
                }

                // The request has ended: its refresh timer must not bring it back
                // past the rules below (re-arming sets a new one).
                clearTimeout(conditional.refreshTimer);

                // Only report failures after the user picked a passkey; the
                // browser ending the request on its own is not something the
                // user did.
                if (picked && typeof config.onError === 'function') {
                    config.onError(err);
                }

                // Re-arm so the autofill entry keeps working, with a cap, but only
                // when there was an entry to keep: not when the options call failed
                // (the server said no, e.g. "Too many passkey requests", and asking
                // again makes it worse), and not when the browser refused the request
                // at once without the user (it can't offer autofill here, and would
                // refuse again).
                offered = armedAt !== null && Date.now() - armedAt >= CONDITIONAL_MIN_LIFETIME_MS;
                if (optionsFailed || (!picked && !offered)) {
                    return;
                }
                if (conditional.restartsLeft > 0) {
                    conditional.restartsLeft--;
                    self.armConditional();
                }
            });
        },

        /**
         * Timer callback: re-arm with a fresh challenge. A hidden tab waits until
         * it is shown again rather than polling the server in the background.
         * Does not count against the failure restarts.
         */
        refreshConditional: function (controller) {
            var self = this;

            if (!conditional || controller !== conditional.controller) {
                return;
            }
            if (document.hidden) {
                document.addEventListener('visibilitychange', function onVisible() {
                    if (!document.hidden) {
                        document.removeEventListener('visibilitychange', onVisible);
                        self.refreshConditional(controller);
                    }
                });
                return;
            }
            this.armConditional();
        },

        /**
         * Whether the enrollment prompt is snoozed: dismissed within the last
         * 30 days, or dismissed too often to show again.
         */
        isEnrollmentSnoozed: function () {
            var dismissedAt, count;

            try {
                dismissedAt = parseInt(localStorage.getItem(ENROLLMENT_DISMISSED_AT_KEY), 10);
                count = parseInt(localStorage.getItem(ENROLLMENT_DISMISS_COUNT_KEY), 10) || 0;
            } catch (e) {
                return false;
            }

            if (count >= ENROLLMENT_MAX_DISMISSALS) {
                return true;
            }

            return !!dismissedAt && (Date.now() - dismissedAt) < ENROLLMENT_COOLDOWN_MS;
        },

        recordEnrollmentDismissal: function () {
            try {
                localStorage.setItem(ENROLLMENT_DISMISSED_AT_KEY, String(Date.now()));
                localStorage.setItem(
                    ENROLLMENT_DISMISS_COUNT_KEY,
                    String((parseInt(localStorage.getItem(ENROLLMENT_DISMISS_COUNT_KEY), 10) || 0) + 1)
                );
            } catch (e) {
                // Storage unavailable (private mode) — dismiss for this page only.
            }
        },

        /**
         * Suggest a default friendly name for a new passkey based on the
         * current browser/platform, e.g. "Chrome on Windows".
         */
        suggestName: function () {
            var ua = navigator.userAgent,
                browser = this.t('Browser'),
                platform = '';

            if (/edg\//i.test(ua)) {
                browser = 'Edge';
            } else if (/opr\//i.test(ua)) {
                browser = 'Opera';
            } else if (/samsungbrowser/i.test(ua)) {
                browser = 'Samsung Internet';
            } else if (/chrome|crios/i.test(ua)) {
                browser = 'Chrome';
            } else if (/firefox|fxios/i.test(ua)) {
                browser = 'Firefox';
            } else if (/safari/i.test(ua)) {
                browser = 'Safari';
            }

            if (/windows/i.test(ua)) {
                platform = 'Windows';
            } else if (/iphone|ipad|ipod/i.test(ua)) {
                platform = 'iOS';
            } else if (/android/i.test(ua)) {
                platform = 'Android';
            } else if (/macintosh|mac os/i.test(ua)) {
                platform = 'macOS';
            } else if (/linux/i.test(ua)) {
                platform = 'Linux';
            }

            return platform ? this.t('%1 on %2', browser, platform) : browser;
        },

        /**
         * Convert a base64url-encoded string to an ArrayBuffer.
         */
        base64urlToBuffer: function (base64url) {
            var base64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
            var padLen = (4 - base64.length % 4) % 4;
            base64 += '='.repeat(padLen);
            var binary = atob(base64);
            var bytes = new Uint8Array(binary.length);

            for (var i = 0; i < binary.length; i++) {
                bytes[i] = binary.charCodeAt(i);
            }

            return bytes.buffer;
        },

        /**
         * Convert an ArrayBuffer to a base64url-encoded string.
         */
        bufferToBase64url: function (buffer) {
            var bytes = new Uint8Array(buffer);
            var binary = '';

            for (var i = 0; i < bytes.length; i++) {
                binary += String.fromCharCode(bytes[i]);
            }

            return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
        },

        /**
         * Prepare creation options received from server for navigator.credentials.create().
         */
        prepareCreationOptions: function (options) {
            var self = this;
            var publicKey = {
                challenge: this.base64urlToBuffer(options.challenge),
                rp: options.rp,
                user: Object.assign({}, options.user, {
                    id: this.base64urlToBuffer(options.user.id)
                }),
                pubKeyCredParams: options.pubKeyCredParams,
                authenticatorSelection: options.authenticatorSelection,
                attestation: options.attestation,
                timeout: options.timeout
            };

            if (options.excludeCredentials && options.excludeCredentials.length) {
                publicKey.excludeCredentials = options.excludeCredentials.map(function (cred) {
                    return Object.assign({}, cred, {
                        id: self.base64urlToBuffer(cred.id)
                    });
                });
            }

            return { publicKey: publicKey };
        },

        /**
         * Prepare request options received from server for navigator.credentials.get().
         */
        prepareRequestOptions: function (options) {
            var self = this;
            var publicKey = {
                challenge: this.base64urlToBuffer(options.challenge),
                rpId: options.rpId,
                userVerification: options.userVerification,
                timeout: options.timeout
            };

            if (options.allowCredentials && options.allowCredentials.length) {
                publicKey.allowCredentials = options.allowCredentials.map(function (cred) {
                    return Object.assign({}, cred, {
                        id: self.base64urlToBuffer(cred.id)
                    });
                });
            }

            return { publicKey: publicKey };
        },

        /**
         * Serialize an attestation (creation) response for sending to server.
         */
        serializeAttestationResponse: function (credential) {
            var response = credential.response;

            return {
                id: credential.id,
                rawId: this.bufferToBase64url(credential.rawId),
                type: credential.type,
                response: {
                    clientDataJSON: this.bufferToBase64url(response.clientDataJSON),
                    attestationObject: this.bufferToBase64url(response.attestationObject),
                    transports: response.getTransports ? response.getTransports() : []
                }
            };
        },

        /**
         * Serialize an assertion (authentication) response for sending to server.
         */
        serializeAssertionResponse: function (credential) {
            var response = credential.response;

            return {
                id: credential.id,
                rawId: this.bufferToBase64url(credential.rawId),
                type: credential.type,
                response: {
                    clientDataJSON: this.bufferToBase64url(response.clientDataJSON),
                    authenticatorData: this.bufferToBase64url(response.authenticatorData),
                    signature: this.bufferToBase64url(response.signature),
                    userHandle: response.userHandle
                        ? this.bufferToBase64url(response.userHandle)
                        : null
                }
            };
        }
    };
}));
