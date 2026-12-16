<?php
/**
 * Copyright © Mage-OS. All rights reserved.
 * See LICENSE.txt for license details.
 */

declare(strict_types=1);

namespace MageOS\PasskeyAuth\Test\Unit\Block\Adminhtml\Tfa;

use MageOS\PasskeyAuth\Block\Adminhtml\Tfa\PasskeyVerifyIdentity;
use Magento\Backend\Block\Template\Context;
use Magento\Backend\Model\UrlInterface;
use Magento\Framework\App\ObjectManager;
use Magento\Framework\ObjectManagerInterface;
use Magento\Framework\Serialize\Serializer\JsonHexTag;
use Magento\TwoFactorAuth\Api\ProviderInterface;
use Magento\TwoFactorAuth\Api\TfaInterface;
use Magento\TwoFactorAuth\Api\TfaProviderSessionInterface;
use PHPUnit\Framework\MockObject\Stub;
use PHPUnit\Framework\TestCase;

class PasskeyVerifyIdentityTest extends TestCase
{
    private TfaInterface&Stub $tfa;

    protected function setUp(): void
    {
        $this->tfa = $this->createStub(TfaInterface::class);
        ObjectManager::setInstance($this->createStub(ObjectManagerInterface::class));
    }

    protected function tearDown(): void
    {
        (new \ReflectionProperty(ObjectManager::class, '_instance'))->setValue(null, null);
    }

    private function components(): array
    {
        $urlBuilder = $this->createStub(UrlInterface::class);
        $urlBuilder->method('getUrl')->willReturnCallback(fn (string $route) => 'https://admin.test/' . $route);
        $urlBuilder->method('getStartupPageUrl')->willReturn('admin/dashboard');
        $context = $this->createStub(Context::class);
        $context->method('getUrlBuilder')->willReturn($urlBuilder);
        $tfaProviderSession = $this->createStub(TfaProviderSessionInterface::class);
        $tfaProviderSession->method('getProviderToConfigure')->willReturn('google');

        $block = new PasskeyVerifyIdentity($context, $tfaProviderSession, $this->tfa, [
            'post_route' => 'tfa/passkey/verifyidentitypost',
            'jsLayout' => ['components' => ['tfa-auth' => ['component' => 'x']]],
            'serializer' => new JsonHexTag(),
        ]);

        return json_decode($block->getJsLayout(), true)['components']['tfa-auth'];
    }

    public function testContinuesToChosenProviderConfigurePage(): void
    {
        $google = $this->createStub(ProviderInterface::class);
        $google->method('getConfigureAction')->willReturn('tfa/google/configure');
        $this->tfa->method('getProviderByCode')
            ->willReturnCallback(fn (string $code) => $code === 'google' ? $google : null);

        $component = $this->components();

        $this->assertSame('https://admin.test/tfa/passkey/verifyidentitypost', $component['postUrl']);
        $this->assertSame('https://admin.test/tfa/google/configure', $component['successUrl']);
    }

    public function testFallsBackToStartupPageForUnknownProvider(): void
    {
        $this->assertSame('https://admin.test/admin/dashboard', $this->components()['successUrl']);
    }
}
