<?php
/**
 * Copyright © Mage-OS. All rights reserved.
 * See LICENSE.txt for license details.
 */

declare(strict_types=1);

namespace MageOS\PasskeyAuth\Observer;

use Magento\Framework\App\Filesystem\DirectoryList;
use Magento\Framework\Component\ComponentRegistrar;
use Magento\Framework\Component\ComponentRegistrarInterface;
use Magento\Framework\DataObject;
use Magento\Framework\Event\Observer;
use Magento\Framework\Event\ObserverInterface;

/**
 * hyva_config_generate_before: add the module to the Hyvä Tailwind sources.
 */
class RegisterModuleForHyvaConfig implements ObserverInterface
{
    private const MODULE_NAME = 'MageOS_PasskeyAuth';

    public function __construct(
        private readonly ComponentRegistrarInterface $componentRegistrar,
        private readonly DirectoryList $directoryList
    ) {
    }

    public function execute(Observer $observer): void
    {
        $config = $observer->getData('config');
        $path = $this->componentRegistrar->getPath(ComponentRegistrar::MODULE, self::MODULE_NAME);
        if (!$config instanceof DataObject || $path === null) {
            return;
        }

        $root = rtrim($this->directoryList->getRoot(), '/') . '/';
        if (str_starts_with($path, $root)) {
            $path = substr($path, strlen($root));
        }

        $extensions = $config->getData('extensions') ?: [];
        $extensions[] = ['src' => $path];
        $config->setData('extensions', $extensions);
    }
}
