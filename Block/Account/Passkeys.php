<?php
/**
 * Copyright © Mage-OS. All rights reserved.
 * See LICENSE.txt for license details.
 */

declare(strict_types=1);

namespace MageOS\PasskeyAuth\Block\Account;

use MageOS\PasskeyAuth\Api\CredentialRepositoryInterface;
use MageOS\PasskeyAuth\Api\Data\CredentialInterface;
use MageOS\PasskeyAuth\Model\Config;
use Magento\Customer\Model\Session as CustomerSession;
use Magento\Framework\View\Element\Template;
use Magento\Framework\View\Element\Template\Context;

class Passkeys extends Template
{
    public function __construct(
        Context $context,
        private readonly CustomerSession $customerSession,
        private readonly CredentialRepositoryInterface $credentialRepository,
        private readonly Config $config,
        array $data = []
    ) {
        parent::__construct($context, $data);
    }

    /**
     * @return CredentialInterface[]
     */
    public function getCredentials(): array
    {
        $customerId = (int) $this->customerSession->getCustomerId();
        return $this->credentialRepository->getByCustomerId($customerId);
    }

    public function getCreatedLabel(CredentialInterface $credential): string
    {
        $createdAt = $credential->getCreatedAt();
        return $createdAt ? $this->formatDate($createdAt, \IntlDateFormatter::MEDIUM) : '';
    }

    public function getLastUsedLabel(CredentialInterface $credential): string
    {
        $lastUsedAt = $credential->getLastUsedAt();
        return $lastUsedAt
            ? $this->formatDate($lastUsedAt, \IntlDateFormatter::MEDIUM, true)
            : (string) __('Never');
    }

    public function getRegistrationOptionsUrl(): string
    {
        return $this->getUrl('passkey/registration/options');
    }

    public function getRegistrationVerifyUrl(): string
    {
        return $this->getUrl('passkey/registration/verify');
    }

    public function getDeleteUrl(): string
    {
        return $this->getUrl('passkey/account/delete');
    }

    public function getRenameUrl(): string
    {
        return $this->getUrl('passkey/account/rename');
    }

    public function getRpId(): string
    {
        return $this->config->getRpId();
    }

    /**
     * The credential ID as the browser reports it (base64url).
     */
    public function getBrowserCredentialId(CredentialInterface $credential): string
    {
        return $this->toBase64Url($credential->getCredentialId());
    }

    /**
     * The WebAuthn user.id the credential was registered with (base64url).
     */
    public function getBrowserUserHandle(CredentialInterface $credential): string
    {
        return $this->toBase64Url($credential->getUserHandle());
    }

    private function toBase64Url(string $base64): string
    {
        return rtrim(strtr($base64, '+/', '-_'), '=');
    }
}
