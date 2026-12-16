/**
 * Copyright © Mage-OS. All rights reserved.
 * See LICENSE.txt for license details.
 */

// Hyvä starts Alpine deferred, after this script runs, so register
// when Alpine initialises, before it walks the page.
window.addEventListener('alpine:init', () => {

    Alpine.data('passkeyManage', () => ({
        message: '',
        messageType: '',
        busy: false,
        rowCount: 0,
        registrationOptionsUrl: '',
        registrationVerifyUrl: '',

        get hasMessage() { return this.message !== ''; },
        get hasRows() { return this.rowCount > 0; },
        get isEmpty() { return this.rowCount === 0; },
        get messageClasses() {
            if (this.messageType === 'error') return 'bg-red-100 text-red-700';
            if (this.messageType === 'success') return 'bg-green-100 text-green-700';
            return 'bg-blue-100 text-blue-700';
        },

        init() {
            this.registrationOptionsUrl = this.$el.dataset.registrationOptionsUrl;
            this.registrationVerifyUrl = this.$el.dataset.registrationVerifyUrl;
            this.rowCount = this.$el.querySelectorAll('[data-entity-id]').length;
        },

        handleMessage(event) {
            this.message = event.detail.text;
            this.messageType = event.detail.type;
        },

        rowDeleted() {
            this.rowCount = Math.max(0, this.rowCount - 1);
        },

        async register() {
            if (this.busy) {
                return;
            }
            if (!passkeyCore.isAvailable()) {
                this.message = window.isSecureContext
                    ? passkeyCore.t('Your browser does not support passkeys.')
                    : passkeyCore.t('Passkeys require a secure (HTTPS) connection.');
                this.messageType = 'error';
                return;
            }

            const answer = prompt(
                passkeyCore.t('Give this passkey a name so you can recognize it later:'),
                passkeyCore.suggestName()
            );
            if (answer === null) {
                return;
            }
            const friendlyName = answer.trim() || null;
            if (friendlyName && (friendlyName.length > 255 || /[<>&]/.test(friendlyName))) {
                this.message = friendlyName.length > 255
                    ? passkeyCore.t('Passkey name must be 255 characters or fewer.')
                    : passkeyCore.t('Passkey names can\'t contain <, > or &.');
                this.messageType = 'error';
                return;
            }
            this.message = '';
            this.messageType = '';
            this.busy = true;

            try {
                const options = await passkeyCore.postJson(this.registrationOptionsUrl, {}, passkeyCore.t('Registration failed.'));
                const challengeToken = options.challengeToken;
                const creationOptions = passkeyCore.prepareCreationOptions(options);
                const credential = await passkeyCore.createCredential(creationOptions);
                const serialized = passkeyCore.serializeAttestationResponse(credential);

                await passkeyCore.postJson(this.registrationVerifyUrl, {
                    challengeToken: challengeToken,
                    credential: serialized,
                    friendlyName: friendlyName
                }, passkeyCore.t('Registration failed.'), passkeyCore.VERIFY_TIMEOUT_MS);

                this.message = passkeyCore.t('Passkey registered successfully.');
                this.messageType = 'success';
                setTimeout(function () { window.location.reload(); }, 1000);
            } catch (err) {
                this.busy = false;
                if (passkeyCore.isTimeout(err)) {
                    this.message = passkeyCore.t('Passkey registration didn\'t complete. Please try again.');
                } else if (err.name === 'NotAllowedError') {
                    this.message = passkeyCore.t('Passkey registration was cancelled.');
                } else if (err.name === 'InvalidStateError') {
                    this.message = passkeyCore.t('This device already has a passkey for your account. Try signing in with it instead.');
                } else {
                    this.message = err.message || passkeyCore.t('Registration failed.');
                }
                this.messageType = 'error';
            }
        }
    }));

    Alpine.data('passkeyRow', () => ({
        // Declared here: Alpine assigns undeclared properties to the outer passkeyManage scope, shared by all rows
        entityId: 0,
        friendlyName: '',
        deleteUrl: '',
        renameUrl: '',
        editing: false,
        editName: '',

        get notEditing() { return !this.editing; },

        init() {
            this.entityId = parseInt(this.$el.dataset.entityId);
            this.friendlyName = this.$el.dataset.friendlyName || '';
            this.editName = this.friendlyName;
            this.deleteUrl = this.$el.closest('[data-delete-url]').dataset.deleteUrl;
            this.renameUrl = this.$el.closest('[data-rename-url]').dataset.renameUrl;
        },

        startRename() {
            this.editing = true;
            this.editName = this.friendlyName;
            this.$nextTick(() => {
                if (this.$refs.nameInput) {
                    this.$refs.nameInput.focus();
                    this.$refs.nameInput.select();
                }
            });
        },

        cancelRename() {
            this.editing = false;
        },

        updateEditName(event) {
            this.editName = event.target.value;
        },

        async saveRename() {
            const newName = this.editName.trim();
            this.editing = false;

            if (!newName) {
                return;
            }

            try {
                const response = await fetch(this.renameUrl, {
                    method: 'POST',
                    headers: {'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest'},
                    body: JSON.stringify({
                        entity_id: this.entityId,
                        friendly_name: newName
                    }),
                    credentials: 'same-origin'
                });
                const result = await response.json();

                if (result.errors) {
                    this.$dispatch('passkey-message', {text: result.message, type: 'error'});
                } else {
                    this.friendlyName = result.friendly_name || newName;
                    this.$refs.nameDisplay.textContent = this.friendlyName;
                }
            } catch (e) {
                this.$dispatch('passkey-message', {text: passkeyCore.t('Failed to rename passkey.'), type: 'error'});
            }
        },

        async deleteRow() {
            const name = this.friendlyName || passkeyCore.t('this passkey');
            if (!confirm(passkeyCore.t('Delete "%1"? You will no longer be able to sign in with it.', name))) {
                return;
            }

            const formData = new URLSearchParams();
            formData.append('form_key', hyva.getFormKey());
            formData.append('entity_id', this.entityId);

            try {
                const response = await fetch(this.deleteUrl, {
                    method: 'POST',
                    headers: {'Content-Type': 'application/x-www-form-urlencoded'},
                    body: formData.toString(),
                    credentials: 'same-origin'
                });
                const result = await response.json();

                if (result.errors) {
                    this.$dispatch('passkey-message', {text: result.message, type: 'error'});
                } else {
                    // $el is the clicked button here; $root is the row.
                    const row = this.$root;

                    this.signalRemaining(row, result.accepted_credentials);
                    row.style.transition = 'opacity 0.3s';
                    row.style.opacity = '0';
                    setTimeout(() => {
                        this.$dispatch('passkey-deleted');
                        row.remove();
                    }, 300);
                    this.$dispatch('passkey-message', {text: passkeyCore.t('Passkey deleted.'), type: 'success'});
                }
            } catch (e) {
                this.$dispatch('passkey-message', {text: passkeyCore.t('Failed to delete passkey.'), type: 'error'});
            }
        },

        signalRemaining(row, accepted) {
            const container = row.closest('[data-rp-id]');
            const userHandle = row.dataset.userHandle;

            if (!container || !Array.isArray(accepted)) {
                return;
            }
            passkeyCore.signalAcceptedCredentials(
                container.dataset.rpId,
                userHandle,
                accepted.filter((other) => other.user_handle === userHandle).map((other) => other.id)
            );
        }
    }));

}, {once: true});
