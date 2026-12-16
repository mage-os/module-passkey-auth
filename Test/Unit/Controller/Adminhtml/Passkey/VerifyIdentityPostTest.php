<?php
/**
 * Copyright © Mage-OS. All rights reserved.
 * See LICENSE.txt for license details.
 */

declare(strict_types=1);

namespace MageOS\PasskeyAuth\Test\Unit\Controller\Adminhtml\Passkey;

use MageOS\PasskeyAuth\Controller\Adminhtml\Passkey\VerifyIdentityPost;
use MageOS\PasskeyAuth\Model\AdminTfa\Engine;
use MageOS\PasskeyAuth\Test\Unit\Traits\MocksJsonResultTrait;
use Magento\Backend\App\Action\Context;
use Magento\Backend\Model\Auth\Session;
use Magento\Framework\App\RequestInterface;
use Magento\Framework\DataObject;
use Magento\Framework\DataObjectFactory;
use Magento\Framework\Exception\LocalizedException;
use Magento\TwoFactorAuth\Api\ProviderInterface;
use Magento\TwoFactorAuth\Api\TfaInterface;
use Magento\TwoFactorAuth\Api\TfaProviderSessionInterface;
use Magento\TwoFactorAuth\Model\AlertInterface;
use Magento\User\Model\User;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\MockObject\Stub;
use PHPUnit\Framework\TestCase;

class VerifyIdentityPostTest extends TestCase
{
    use MocksJsonResultTrait;

    private const USER_ID = 7;

    private array $params = [];
    private User&Stub $user;
    private Session&Stub $session;
    private TfaProviderSessionInterface&Stub $tfaProviderSession;
    private TfaInterface&Stub $tfa;
    private Engine&Stub $engine;
    private AlertInterface&Stub $alert;

    protected function setUp(): void
    {
        $this->createJsonResultStub();
        $this->user = $this->createStub(User::class);
        $this->user->method('getId')->willReturn(self::USER_ID);
        $this->user->method('getUserName')->willReturn('admin');
        $this->session = $this->createStub(Session::class);
        $this->session->method('__call')
            ->willReturnCallback(fn (string $method) => $method === 'getUser' ? $this->user : null);
        $this->tfaProviderSession = $this->createStub(TfaProviderSessionInterface::class);
        $this->tfa = $this->createStub(TfaInterface::class);
        $this->engine = $this->createStub(Engine::class);
        $this->alert = $this->createStub(AlertInterface::class);
    }

    private function controller(): VerifyIdentityPost
    {
        $request = $this->createStub(RequestInterface::class);
        $request->method('getParam')->willReturnCallback(fn (string $key) => $this->params[$key] ?? null);
        $context = $this->createStub(Context::class);
        $context->method('getRequest')->willReturn($request);
        $dataObjectFactory = $this->createStub(DataObjectFactory::class);
        $dataObjectFactory->method('create')->willReturnCallback(fn (array $args) => new DataObject($args['data']));

        return new VerifyIdentityPost(
            $context,
            $this->session,
            $this->jsonFactoryMock,
            $this->tfaProviderSession,
            $this->tfa,
            $this->engine,
            $dataObjectFactory,
            $this->alert
        );
    }

    private function isAllowed(VerifyIdentityPost $controller): bool
    {
        return (new \ReflectionMethod($controller, '_isAllowed'))->invoke($controller);
    }

    public function testReturnsRequestOptionsWithoutCredential(): void
    {
        $options = ['challenge' => 'abc', 'challengeToken' => 'tok'];
        $this->engine->method('getAuthenticationOptions')->willReturn($options);
        $this->tfaProviderSession = $this->createMock(TfaProviderSessionInterface::class);
        $this->tfaProviderSession->expects($this->never())->method('setNewProviderConfigurationAllowed');

        $this->controller()->execute();

        $this->assertSame($options, $this->capturedData);
    }

    public function testValidAssertionAllowsNewProviderConfiguration(): void
    {
        $this->params = ['challenge_token' => 'tok', 'credential' => '{"id":"x"}'];
        $this->engine = $this->createMock(Engine::class);
        $this->engine->expects($this->once())
            ->method('verify')
            ->with(
                $this->user,
                $this->callback(fn (DataObject $data) => $data->getData('challenge_token') === 'tok'
                    && $data->getData('credential') === '{"id":"x"}')
            )
            ->willReturn(true);
        $this->tfaProviderSession = $this->createMock(TfaProviderSessionInterface::class);
        $this->tfaProviderSession->expects($this->once())
            ->method('setNewProviderConfigurationAllowed')
            ->with(TfaProviderSessionInterface::ALLOW);

        $this->controller()->execute();

        $this->assertSame(['success' => true], $this->capturedData);
    }

    public function testFailedAssertionDoesNotAllowConfigurationAndRaisesAlert(): void
    {
        $this->params = ['challenge_token' => 'tok', 'credential' => '{"id":"x"}'];
        $this->engine->method('verify')->willThrowException(new LocalizedException(__('Passkey mismatch.')));
        $this->tfaProviderSession = $this->createMock(TfaProviderSessionInterface::class);
        $this->tfaProviderSession->expects($this->never())->method('setNewProviderConfigurationAllowed');
        $this->alert = $this->createMock(AlertInterface::class);
        $this->alert->expects($this->once())
            ->method('event')
            ->with(
                'MageOS_PasskeyAuth',
                'Passkey identity verification failed',
                AlertInterface::LEVEL_WARNING,
                'admin'
            );

        $this->controller()->execute();

        $this->assertFalse($this->capturedData['success']);
        $this->assertSame('Passkey mismatch.', (string) $this->capturedData['message']);
    }

    public function testUnexpectedErrorReturnsGenericMessage(): void
    {
        $this->params = ['challenge_token' => 'tok', 'credential' => '{"id":"x"}'];
        $this->engine->method('verify')->willThrowException(new \RuntimeException('internal detail'));

        $this->controller()->execute();

        $this->assertFalse($this->capturedData['success']);
        $this->assertSame('Passkey verification failed. Please try again.', (string) $this->capturedData['message']);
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
        $this->session = $this->createStub(Session::class);
        $this->session->method('__call')
            ->willReturnCallback(fn (string $method) => $method === 'getUser' && $hasUser ? $this->user : null);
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
