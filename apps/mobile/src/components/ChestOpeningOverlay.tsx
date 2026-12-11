import { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { RootModal } from './RootModal';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { type ThemePalette } from '@life-quest/core/designTokens';
import { AVATAR_IMAGES, getChestImage, getItemImage } from '../assets/images';
import { useMobileGameStore } from '../stores/useMobileGameStore';
import { usePalette } from '../theme/usePalette';
import { useRewardEventTimers } from '../hooks/useRewardEventTimers';
import { useReducedMotion } from '../hooks/useReducedMotion';

const getReveal = () => useMobileGameStore.getState().pendingChestReveal;
const rarityLabels = { common: 'コモン', uncommon: 'アンコモン', rare: 'レア', epic: 'エピック', legendary: 'レジェンダリー' };
const slotLabels = { weapon: '武器', armor: '防具', accessory: 'アクセサリー' };
type Phase = 'idle' | 'revealing' | 'revealed';

/** Presentation only: rewards are already committed by the existing local/cloud open path. */
export function ChestOpeningOverlay() {
    const event = useMobileGameStore((state) => state.pendingChestReveal);
    const clear = useMobileGameStore((state) => state.clearPendingChestReveal);
    const avatar = useMobileGameStore((state) => state.character.avatar);
    const { palette: p } = usePalette();
    const { width, fontScale } = useWindowDimensions();
    const s = styles(p, width < 360 || fontScale >= 1.5);
    const router = useRouter();
    const reduced = useReducedMotion();
    const { schedule, isCurrent, active } = useRewardEventTimers(event, getReveal);
    const [phase, setPhase] = useState<Phase>('idle');
    const [canDismiss, setCanDismiss] = useState(false);
    const scale = useRef(new Animated.Value(1)).current;
    const opacity = useRef(new Animated.Value(1)).current;
    const shake = useRef(new Animated.Value(0)).current;

    useEffect(() => { setPhase('idle'); setCanDismiss(false); }, [event]);
    useEffect(() => {
        if (phase === 'revealing') return schedule(() => setPhase('revealed'), 900);
        if (phase === 'revealed') return schedule(() => setCanDismiss(true), 1500);
    }, [phase, schedule]);

    useEffect(() => {
        scale.setValue(phase === 'revealed' && !reduced ? 0.85 : 1); opacity.setValue(1); shake.setValue(0);
        if (!active || reduced) return;
        const animation = phase === 'idle'
            ? Animated.loop(Animated.sequence([
                Animated.timing(shake, { toValue: 1, duration: 400, useNativeDriver: true }),
                Animated.timing(shake, { toValue: -1, duration: 400, useNativeDriver: true }),
            ]))
            : phase === 'revealing'
                ? Animated.parallel([
                    Animated.timing(scale, { toValue: 1.5, duration: 850, useNativeDriver: true }),
                    Animated.timing(opacity, { toValue: 0, duration: 850, useNativeDriver: true }),
                ])
                : Animated.spring(scale, { toValue: 1, useNativeDriver: true });
        animation.start();
        return () => animation.stop();
    }, [active, event, phase, reduced, scale, opacity, shake]);

    if (!event || !active) return null;
    const equipment = event.equipment;
    const starter = event.isStarterCharacter && !equipment;
    const accent = equipment ? p.rarity[equipment.rarity] : starter ? p.chest.blue : p.accent.gold;
    const dismiss = () => { if (isCurrent() && phase === 'revealed' && canDismiss) clear(); };
    const advance = () => {
        if (!isCurrent()) return;
        if (phase === 'idle') setPhase('revealing'); else dismiss();
    };
    const goToBattle = () => {
        if (!isCurrent() || phase !== 'revealed') return;
        clear();
        router.push('/(tabs)/map');
    };
    return (
        <RootModal visible transparent animationType={reduced ? 'none' : 'fade'} onRequestClose={dismiss}>
            <SafeAreaView style={s.backdrop}>
                <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button"
                    accessible={phase === 'idle'} importantForAccessibility={phase === 'idle' ? 'yes' : 'no'}
                    accessibilityLabel={phase === 'idle' ? '宝箱を開ける' : undefined} onPress={advance} />
                {phase !== 'idle' && <View pointerEvents="none" style={[s.glow, { backgroundColor: accent }]} />}
                {phase === 'revealed' && !reduced && <Text pointerEvents="none" style={[s.sparkles, { color: accent }]} accessibilityElementsHidden>✨ ✦ ✨</Text>}
                <Animated.View pointerEvents={phase === 'revealed' ? 'auto' : 'none'} style={[s.content, {
                    opacity, transform: [{ scale }, { rotate: shake.interpolate({ inputRange: [-1, 1], outputRange: ['-4deg', '4deg'] }) }],
                }]}>
                    {phase !== 'revealed' ? (
                        <>
                            <Animated.Image source={getChestImage(event.chestType)!} style={s.chest} resizeMode="contain" accessibilityLabel={event.label} />
                            <Text style={s.label}>{event.label}</Text>
                            <Text style={s.hint}>{phase === 'idle' ? 'タップして開ける' : '開封中…'}</Text>
                        </>
                    ) : (
                        <View style={[s.card, { borderColor: accent }]} accessibilityViewIsModal onAccessibilityEscape={dismiss}>
                            <ScrollView style={s.scroll} contentContainerStyle={s.cardContent}>
                                {starter ? (
                                    <>
                                        <Animated.Image source={AVATAR_IMAGES[avatar]} style={s.item} resizeMode="cover" accessibilityLabel="解放したキャラクター" />
                                        <Text style={[s.title, { color: accent }]} accessibilityRole="header">キャラクター解放！</Text>
                                        <Text style={s.description}>バトルが解放されました</Text>
                                    </>
                                ) : equipment ? (
                                    <>
                                        {getItemImage(equipment.templateId) ? <Animated.Image source={getItemImage(equipment.templateId)!} style={s.item} resizeMode="contain" accessibilityLabel={equipment.name} /> : <Text style={s.fallback}>⚔️</Text>}
                                        <Text style={[s.badge, { color: accent }]}>{rarityLabels[equipment.rarity]} · {slotLabels[equipment.slot]}</Text>
                                        <Text style={[s.title, { color: accent }]} accessibilityRole="header">{equipment.name}</Text>
                                        {([['攻撃', equipment.attackBonus], ['防御', equipment.defenseBonus], ['HP', equipment.hpBonus]] as const)
                                            .filter(([, value]) => value > 0).map(([label, value]) => (
                                                <View key={label} style={s.stat}><Text style={s.statLabel}>{label}</Text><Text style={s.statValue}>+{value}</Text></View>
                                            ))}
                                    </>
                                ) : <Text style={[s.title, { color: accent }]} accessibilityRole="header">宝箱を開封しました</Text>}
                            </ScrollView>
                            <View style={s.actions}>
                                {starter && (
                                    <Pressable accessibilityRole="button" accessibilityLabel="バトルへ" onPress={goToBattle} style={s.primary}>
                                        <Text style={s.primaryText}>⚔️ バトルへ</Text>
                                    </Pressable>
                                )}
                                <Pressable accessibilityRole="button" accessibilityLabel={equipment ? 'インベントリに追加' : '閉じる'}
                                    disabled={!canDismiss} accessibilityState={{ disabled: !canDismiss }} onPress={dismiss}
                                    style={[equipment ? s.primary : s.secondary, !canDismiss && { opacity: 0.5 }]}>
                                    <Text style={equipment ? s.primaryText : s.secondaryText}>{equipment ? 'インベントリに追加' : '閉じる'}</Text>
                                </Pressable>
                            </View>
                        </View>
                    )}
                </Animated.View>
            </SafeAreaView>
        </RootModal>
    );
}

function styles(p: ThemePalette, compact: boolean) {
    const chestSize = compact ? 144 : 192;
    const cardPadding = compact ? 16 : 28;
    return StyleSheet.create({
        backdrop: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 16, backgroundColor: 'rgba(0,0,0,0.82)' },
        content: { width: '100%', maxWidth: 384, maxHeight: '100%', alignItems: 'center' },
        chest: { width: chestSize, height: chestSize },
        // The scrim is always dark, including light theme.
        label: { color: '#f1f5f9', fontSize: 18, fontWeight: '700', marginTop: compact ? 16 : 32, textAlign: 'center' },
        hint: { color: '#cbd5e1', fontSize: 14, marginTop: 8, textAlign: 'center' },
        glow: { position: 'absolute', width: 300, height: 300, borderRadius: 150, opacity: 0.2 },
        card: { width: '100%', flexShrink: 1, overflow: 'hidden', borderWidth: 2, borderRadius: 24, backgroundColor: p.bg.card },
        scroll: { width: '100%', flexGrow: 0, flexShrink: 1 },
        cardContent: { paddingHorizontal: cardPadding, paddingTop: compact ? 16 : 28, paddingBottom: 8, alignItems: 'center' },
        actions: { gap: 8, paddingHorizontal: cardPadding, paddingTop: 8, paddingBottom: compact ? 16 : 24 },
        sparkles: { position: 'absolute', top: '20%', fontSize: 28, textAlign: 'center' },
        item: { width: 96, height: 96, borderRadius: 12, marginBottom: 12 },
        fallback: { fontSize: 64 },
        badge: { fontSize: 12, fontWeight: '700', marginBottom: 8, textAlign: 'center' },
        title: { fontSize: 24, fontWeight: '800', textAlign: 'center', marginBottom: 4 },
        description: { color: p.text.secondary, fontSize: 14, textAlign: 'center', marginBottom: 8 },
        stat: { width: '100%', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between',
            gap: 8, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, backgroundColor: p.bg.secondary, marginBottom: 8 },
        statLabel: { color: p.text.secondary, fontSize: 14, maxWidth: '100%' }, statValue: { color: p.accent.emerald, fontSize: 14, fontWeight: '700', maxWidth: '100%' },
        primary: { width: '100%', minHeight: 48, justifyContent: 'center', alignItems: 'center', borderRadius: 12, padding: 12, backgroundColor: p.accent.primary },
        secondary: { width: '100%', minHeight: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 12, padding: 12, backgroundColor: p.bg.secondary },
        primaryText: { color: '#fff', fontSize: 16, fontWeight: '700', textAlign: 'center' },
        secondaryText: { color: p.text.secondary, fontSize: 14, textAlign: 'center' },
    });
}
