<?php
/**
 * Copyright © Mage-OS. All rights reserved.
 * See LICENSE.txt for license details.
 */

declare(strict_types=1);

namespace MageOS\PasskeyAuth\Test\Unit\Observer;

use MageOS\PasskeyAuth\Observer\RegisterModuleForHyvaConfig;
use Magento\Framework\App\Filesystem\DirectoryList;
use Magento\Framework\Component\ComponentRegistrarInterface;
use Magento\Framework\DataObject;
use Magento\Framework\Event\Observer;
use PHPUnit\Framework\TestCase;

class RegisterModuleForHyvaConfigTest extends TestCase
{
    private const ROOT = '/var/www/html';

    public function testAddsModulePathRelativeToRoot(): void
    {
        $config = new DataObject();

        $this->observer(self::ROOT . '/vendor/mage-os/module-passkey-auth')
            ->execute(new Observer(['config' => $config]));

        $this->assertSame(
            [['src' => 'vendor/mage-os/module-passkey-auth']],
            $config->getData('extensions')
        );
    }

    public function testKeepsExtensionsRegisteredByOtherModules(): void
    {
        $config = new DataObject(['extensions' => [['src' => 'app/code/MageOS/RMA']]]);

        $this->observer(self::ROOT . '/app/code/MageOS/PasskeyAuth')
            ->execute(new Observer(['config' => $config]));

        $this->assertSame(
            [['src' => 'app/code/MageOS/RMA'], ['src' => 'app/code/MageOS/PasskeyAuth']],
            $config->getData('extensions')
        );
    }

    public function testKeepsPathOutsideRootAsIs(): void
    {
        $config = new DataObject();

        $this->observer('/opt/modules/passkey-auth')->execute(new Observer(['config' => $config]));

        $this->assertSame([['src' => '/opt/modules/passkey-auth']], $config->getData('extensions'));
    }

    public function testIgnoresMissingConfig(): void
    {
        $observer = new Observer();

        $this->observer(self::ROOT . '/app/code/MageOS/PasskeyAuth')->execute($observer);

        $this->assertNull($observer->getData('config'));
    }

    private function observer(string $modulePath): RegisterModuleForHyvaConfig
    {
        $registrar = $this->createStub(ComponentRegistrarInterface::class);
        $registrar->method('getPath')->willReturn($modulePath);

        $directoryList = $this->createStub(DirectoryList::class);
        $directoryList->method('getRoot')->willReturn(self::ROOT);

        return new RegisterModuleForHyvaConfig($registrar, $directoryList);
    }
}
