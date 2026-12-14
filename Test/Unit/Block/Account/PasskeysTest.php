<?php
/**
 * Copyright © Mage-OS. All rights reserved.
 * See LICENSE.txt for license details.
 */

declare(strict_types=1);

namespace MageOS\PasskeyAuth\Test\Unit\Block\Account;

use MageOS\PasskeyAuth\Api\Data\CredentialInterface;
use MageOS\PasskeyAuth\Block\Account\Passkeys;
use MageOS\PasskeyAuth\Model\Config;
use MageOS\PasskeyAuth\Test\Unit\Traits\MocksCredentialRepositoryTrait;
use MageOS\PasskeyAuth\Test\Unit\Traits\MocksCustomerSessionTrait;
use Magento\Framework\View\Element\Template\Context;
use PHPUnit\Framework\MockObject\Stub;
use PHPUnit\Framework\TestCase;

class PasskeysTest extends TestCase
{
    use MocksCustomerSessionTrait;
    use MocksCredentialRepositoryTrait;

    private Context&Stub $contextMock;
    private Config&Stub $config;
    private ?Passkeys $block = null;

    protected function setUp(): void
    {
        $this->contextMock = $this->createStub(Context::class);
        $this->config = $this->createStub(Config::class);
        $this->createCustomerSessionStub();
        $this->createCredentialRepositoryStub();
    }

    private function block(): Passkeys
    {
        return $this->block ??= new Passkeys(
            $this->contextMock,
            $this->customerSessionMock,
            $this->credentialRepositoryMock,
            $this->config
        );
    }

    public function testGetCredentials(): void
    {
        $customerId = 42;
        $credentials = [
            $this->createStub(CredentialInterface::class),
            $this->createStub(CredentialInterface::class),
        ];

        $this->configureLoggedIn($customerId);
        $this->configureGetByCustomerId($customerId, $credentials);

        $this->assertSame($credentials, $this->block()->getCredentials());
    }

    public function testGetRpId(): void
    {
        $this->config->method('getRpId')->willReturn('shop.example.com');

        $this->assertSame('shop.example.com', $this->block()->getRpId());
    }

    public function testBrowserIdsAreUnpaddedBase64Url(): void
    {
        $rawId = "\xfb\xff\xfe\x01\x02";
        $rawHandle = "\xff\xef\xbe\xad";
        $credential = $this->createStub(CredentialInterface::class);
        $credential->method('getCredentialId')->willReturn(base64_encode($rawId));
        $credential->method('getUserHandle')->willReturn(base64_encode($rawHandle));

        $this->assertSame('-__-AQI', $this->block()->getBrowserCredentialId($credential));
        $this->assertSame('_---rQ', $this->block()->getBrowserUserHandle($credential));
    }
}
