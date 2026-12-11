import { useLayoutEffect } from 'react';
import { Modal, type ModalProps } from 'react-native';
import { registerRootModal } from '../platform/rootModalPresence';

/** Root overlays can cover a screen while its navigation route remains focused. */
export function RootModal({ visible = true, ...props }: ModalProps) {
    useLayoutEffect(() => visible ? registerRootModal() : undefined, [visible]);
    return <Modal visible={visible} {...props} />;
}
