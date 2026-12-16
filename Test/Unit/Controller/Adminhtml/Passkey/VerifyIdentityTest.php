<?php
/**
 * Copyright © Mage-OS. All rights reserved.
 * See LICENSE.txt for license details.
 */

declare(strict_types=1);

namespace MageOS\PasskeyAuth\Test\Unit\Controller\Adminhtml\Passkey;

use MageOS\PasskeyAuth\Controller\Adminhtml\Passkey\VerifyIdentity;
use MageOS\PasskeyAuth\Model\AdminTfa\Engine;
use Magento\Backend\App\Action\Context;
use Magento\Backend\Model\Auth\Session;
use Magento\Framework\Controller\ResultFactory;
use Magento\Framework\View\Page\Config as PageConfig;
use Magento\Framework\View\Page\Title;
use Magento\Framework\View\Result\Page;
use Magento\TwoFactorAuth\Api\ProviderInterface;
use Magento\TwoFactorAuth\Api\TfaInterface;
use Magento\TwoFactorAuth\Api\TfaProviderSessionInterface;
use Magento\User\Model\User;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\MockObject\Stub;
use PHPUnit\Framework\TestCase;

class VerifyIdentityTest extends TestCase
{
    private const USER_ID = 7;

    private ResultFactory&Stub $resultFactory;
    private Session&Stub $session;
    private TfaInterface&Stub $tfa;
    private TfaProviderSessionInterface&Stub $tfaProviderSession;

    protected function setUp(): void
    {
        $this->resultFactory = $this->createStub(ResultFactory::class);
        $this->session = $this->createStub(Session::class);
        $this->tfa = $this->createStub(TfaInterface::class);
        $this->tfaProviderSession = $this->createStub(TfaProviderSessionInterface::class);
    }

    private function controller(): VerifyIdentity
    {
        $context = $this->createStub(Context::class);
        $context->method('getResultFactory')->willReturn($this->resultFactory);

        return new VerifyIdentity($context, $this->session, $this->tfa, $this->tfaProviderSession);
    }

    private function isAllowed(VerifyIdentity $controller): bool
    {
        return (new \ReflectionMethod($controller, '_isAllowed'))->invoke($controller);
    }

    public function testRendersVerificationPage(): void
    {
        $title = $this->createMock(Title::class);
        $title->expects($this->once())->method('set')->with(__('Passkey Verification'));
        $pageConfig = $this->createStub(PageConfig::class);
        $pageConfig->method('getTitle')->willReturn($title);
        $page = $this->createStub(Page::class);
        $page->method('getConfig')->willReturn($pageConfig);
        $this->resultFactory->method('create')->willReturn($page);

        $this->assertSame($page, $this->controller()->execute());
    }

    public static function accessCases(): array
    {
        return [
            'pending verification' => [true, false, 'google', true, true, true],
            'no admin user' => [false, false, 'google', true, true, false],
            'already verified' => [true, true, 'google', true, true, false],
            'no provider chosen' => [true, false, null, true, true, false],
            'passkey not allowed for user' => [true, false, 'google', false, true, false],
            'passkey not configured' => [true, false, 'google', true, false, false],
        ];
    }

    #[DataProvider('accessCases')]
    public function testAccess(
        bool $hasUser,
        bool $alreadyAllowed,
        ?string $providerToConfigure,
        bool $passkeyAllowed,
        bool $passkeyActive,
        bool $expected
    ): void {
        $user = $this->createStub(User::class);
        $user->method('getId')->willReturn(self::USER_ID);
        $this->session->method('__call')
            ->willReturnCallback(fn (string $method) => $method === 'getUser' && $hasUser ? $user : null);
        $this->tfaProviderSession->method('isNewProviderConfigurationAllowed')->willReturn($alreadyAllowed);
        $this->tfaProviderSession->method('getProviderToConfigure')->willReturn($providerToConfigure);
        $provider = $this->createStub(ProviderInterface::class);
        $provider->method('isActive')->willReturn($passkeyActive);
        $this->tfa->method('getProviderIsAllowed')->willReturnCallback(
            fn (int $userId, string $code) => $passkeyAllowed && $userId === self::USER_ID && $code === Engine::CODE
        );
        $this->tfa->method('getProvider')->willReturn($provider);

        $this->assertSame($expected, $this->isAllowed($this->controller()));
    }
}
