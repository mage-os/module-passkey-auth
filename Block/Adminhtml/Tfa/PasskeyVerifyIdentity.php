<?php
/**
 * Copyright © Mage-OS. All rights reserved.
 * See LICENSE.txt for license details.
 */

declare(strict_types=1);

namespace MageOS\PasskeyAuth\Block\Adminhtml\Tfa;

use Magento\Backend\Block\Template\Context;
use Magento\TwoFactorAuth\Api\TfaInterface;
use Magento\TwoFactorAuth\Api\TfaProviderSessionInterface;

/**
 * Passkey identity check before configuring another 2FA provider; continues to that provider's configure page.
 */
class PasskeyVerifyIdentity extends Passkey
{
    public function __construct(
        Context $context,
        private readonly TfaProviderSessionInterface $tfaProviderSession,
        private readonly TfaInterface $tfa,
        array $data = []
    ) {
        parent::__construct($context, $data);
    }

    protected function getSuccessUrl(): string
    {
        $provider = $this->tfa->getProviderByCode((string) $this->tfaProviderSession->getProviderToConfigure());

        return $provider !== null
            ? $this->getUrl($provider->getConfigureAction())
            : parent::getSuccessUrl();
    }
}
