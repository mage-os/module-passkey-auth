<?php
/**
 * Copyright © Mage-OS. All rights reserved.
 * See LICENSE.txt for license details.
 */

declare(strict_types=1);

namespace MageOS\PasskeyAuth\Test\Unit\Model;

use MageOS\PasskeyAuth\Model\PasskeyTokenService;
use Magento\Authorization\Model\UserContextInterface;
use Magento\Integration\Api\Data\UserTokenParametersInterface;
use Magento\Integration\Api\Data\UserTokenParametersInterfaceFactory;
use Magento\Integration\Api\UserTokenIssuerInterface;
use Magento\Integration\Model\CustomUserContext;
use Magento\Integration\Model\CustomUserContextFactory;
use PHPUnit\Framework\MockObject\MockObject;
use PHPUnit\Framework\MockObject\Stub;
use PHPUnit\Framework\TestCase;

class PasskeyTokenServiceTest extends TestCase
{
    private UserTokenIssuerInterface&Stub $tokenIssuer;
    private UserTokenParametersInterfaceFactory&Stub $tokenParametersFactory;
    private CustomUserContextFactory&Stub $userContextFactory;
    private ?PasskeyTokenService $service = null;

    protected function setUp(): void
    {
        $this->tokenIssuer = $this->createStub(UserTokenIssuerInterface::class);
        $this->tokenParametersFactory = $this->createStub(UserTokenParametersInterfaceFactory::class);
        $this->userContextFactory = $this->createStub(CustomUserContextFactory::class);
    }

    private function service(): PasskeyTokenService
    {
        return $this->service ??= new PasskeyTokenService(
            $this->tokenIssuer,
            $this->tokenParametersFactory,
            $this->userContextFactory
        );
    }

    public function testCreateTokenForCustomer(): void
    {
        $customerId = 42;
        $expectedToken = 'abc123tokenvalue';

        $userContext = $this->createStub(CustomUserContext::class);
        $tokenParams = $this->createStub(UserTokenParametersInterface::class);

        $userContextFactory = $this->createMock(CustomUserContextFactory::class);
        $this->userContextFactory = $userContextFactory;
        $userContextFactory->expects($this->once())
            ->method('create')
            ->with([
                'userId' => $customerId,
                'userType' => UserContextInterface::USER_TYPE_CUSTOMER,
            ])
            ->willReturn($userContext);

        $this->tokenParametersFactory->method('create')->willReturn($tokenParams);

        $tokenIssuer = $this->createMock(UserTokenIssuerInterface::class);
        $this->tokenIssuer = $tokenIssuer;
        $tokenIssuer->expects($this->once())
            ->method('create')
            ->with($userContext, $tokenParams)
            ->willReturn($expectedToken);

        $this->assertSame($expectedToken, $this->service()->createTokenForCustomer($customerId));
    }

    public function testCreateTokenUsesFreshDefaultParameters(): void
    {
        $tokenParametersFactory = $this->createMock(UserTokenParametersInterfaceFactory::class);
        $this->tokenParametersFactory = $tokenParametersFactory;
        $tokenParametersFactory->expects($this->once())
            ->method('create')
            ->willReturn($this->createStub(UserTokenParametersInterface::class));

        $this->userContextFactory->method('create')->willReturn($this->createStub(CustomUserContext::class));
        $this->tokenIssuer->method('create')->willReturn('token');

        $this->assertSame('token', $this->service()->createTokenForCustomer(7));
    }
}
