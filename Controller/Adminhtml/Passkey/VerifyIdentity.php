<?php
/**
 * Copyright © Mage-OS. All rights reserved.
 * See LICENSE.txt for license details.
 */

declare(strict_types=1);

namespace MageOS\PasskeyAuth\Controller\Adminhtml\Passkey;

use MageOS\PasskeyAuth\Model\AdminTfa\Engine;
use Magento\Backend\App\Action\Context;
use Magento\Backend\Model\Auth\Session;
use Magento\Framework\App\Action\HttpGetActionInterface;
use Magento\Framework\Controller\ResultFactory;
use Magento\Framework\View\Result\Page;
use Magento\TwoFactorAuth\Api\TfaInterface;
use Magento\TwoFactorAuth\Api\TfaProviderSessionInterface;
use Magento\TwoFactorAuth\Controller\Adminhtml\AbstractAction;

class VerifyIdentity extends AbstractAction implements HttpGetActionInterface
{
    public function __construct(
        Context $context,
        private readonly Session $session,
        private readonly TfaInterface $tfa,
        private readonly TfaProviderSessionInterface $tfaProviderSession
    ) {
        parent::__construct($context);
    }

    public function execute(): Page
    {
        /** @var Page $page */
        $page = $this->resultFactory->create(ResultFactory::TYPE_PAGE);
        $page->getConfig()->getTitle()->set(__('Passkey Verification'));
        return $page;
    }

    protected function _isAllowed(): bool
    {
        $user = $this->session->getUser();

        return $user !== null
            && !$this->tfaProviderSession->isNewProviderConfigurationAllowed()
            && $this->tfaProviderSession->getProviderToConfigure()
            && $this->tfa->getProviderIsAllowed((int) $user->getId(), Engine::CODE)
            && $this->tfa->getProvider(Engine::CODE)->isActive((int) $user->getId());
    }
}
