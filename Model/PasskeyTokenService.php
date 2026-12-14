<?php
/**
 * Copyright © Mage-OS. All rights reserved.
 * See LICENSE.txt for license details.
 */

declare(strict_types=1);

namespace MageOS\PasskeyAuth\Model;

use Magento\Authorization\Model\UserContextInterface;
use Magento\Integration\Api\Data\UserTokenParametersInterfaceFactory;
use Magento\Integration\Api\UserTokenIssuerInterface;
use Magento\Integration\Model\CustomUserContextFactory;

class PasskeyTokenService
{
    public function __construct(
        private readonly UserTokenIssuerInterface $tokenIssuer,
        private readonly UserTokenParametersInterfaceFactory $tokenParametersFactory,
        private readonly CustomUserContextFactory $userContextFactory
    ) {
    }

    public function createTokenForCustomer(int $customerId): string
    {
        $userContext = $this->userContextFactory->create([
            'userId' => $customerId,
            'userType' => UserContextInterface::USER_TYPE_CUSTOMER,
        ]);
        return $this->tokenIssuer->create($userContext, $this->tokenParametersFactory->create());
    }
}
