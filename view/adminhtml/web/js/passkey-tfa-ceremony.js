/**
 * Copyright © Mage-OS. All rights reserved.
 * See LICENSE.txt for license details.
 */

/**
 * Shared two-phase flow for the admin passkey 2FA screens:
 * POST for options -> browser WebAuthn call -> POST the serialized credential.
 */
define([
    'uiComponent',
    'jquery',
    'MageOS_PasskeyAuth/js/passkey-core',
    'mage/translate'
], function (Component, $, passkeyCore, $t) {
    return Component.extend({
        defaults: {
            postUrl: '',
            successUrl: '',
            failureMessage: $t('Passkey verification failed.'),
            currentStep: 'idle',
            errorMessage: ''
        },

        initObservable: function () {
            this._super().observe(['currentStep', 'errorMessage']);
            return this;
        },

        initialize: function () {
            this._super();

            if (!passkeyCore.isAvailable()) {
                this.currentStep('no-webauthn');
            }

            return this;
        },

        /**
         * @param {String} busyStep - step shown while the ceremony runs
         * @param {Function} browserCall - options => Promise of the serialized credential
         * @returns {Promise<Boolean>} true when the server accepted the credential
         */
        runCeremony: function (busyStep, browserCall) {
            var self = this;

            this.currentStep(busyStep);
            this.errorMessage('');

            return this.post({})
                .then(function (options) {
                    return browserCall(options).then(function (credential) {
                        return self.post({
                            challenge_token: options.challengeToken,
                            credential: JSON.stringify(credential)
                        }, passkeyCore.VERIFY_TIMEOUT_MS);
                    });
                })
                .then(function () {
                    return true;
                })
                .catch(function (err) {
                    if (err && err.name === 'AbortError') {
                        self.currentStep('idle');
                    } else {
                        self.errorMessage(self.describeError(err));
                        self.currentStep('error');
                    }
                    return false;
                });
        },

        /**
         * Browser WebAuthn failures arrive as DOMExceptions whose messages are
         * written for developers; server failures carry a message for the user.
         *
         * @param {Error} err
         * @returns {String}
         */
        describeError: function (err) {
            if (passkeyCore.isTimeout(err)) {
                return $t('The passkey request didn\'t complete. Please try again.');
            }
            if (typeof DOMException !== 'undefined' && err instanceof DOMException) {
                switch (err.name) {
                    case 'NotAllowedError':
                        return $t('The passkey request was cancelled or timed out, or no matching passkey was found on this device.');
                    case 'InvalidStateError':
                        return $t('This authenticator is already registered.');
                    case 'SecurityError':
                        return $t('Passkeys are not allowed on this domain. Check that the admin URL uses HTTPS and matches the store domain.');
                    default:
                        return this.failureMessage;
                }
            }

            return err && err.message ? err.message : this.failureMessage;
        },

        /**
         * @param {Object} data
         * @param {Number} [timeout] defaults to passkeyCore.REQUEST_TIMEOUT_MS
         * @returns {Promise<Object>} rejects with an Error carrying the server message when success is false
         */
        post: function (data, timeout) {
            var self = this;

            return Promise.resolve($.ajax({
                url: this.postUrl,
                type: 'POST',
                dataType: 'json',
                timeout: timeout || passkeyCore.REQUEST_TIMEOUT_MS,
                data: $.extend({form_key: window.FORM_KEY}, data)
            })).catch(function (xhr) {
                var error;

                if (xhr && xhr.statusText === 'timeout') {
                    error = new Error('');
                    error.name = 'TimeoutError';
                    throw error;
                }
                throw new Error($t('Server error. Please try again.'));
            }).then(function (response) {
                if (response.success === false) {
                    throw new Error(response.message || self.failureMessage);
                }
                return response;
            });
        }
    });
});
