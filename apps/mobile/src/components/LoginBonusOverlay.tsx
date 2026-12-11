/**
 * Mobile版ログインボーナス演出。Webと同じ連続ログイン日数・獲得XP・特別報酬を表示する。
 */
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { RootModal } from './RootModal';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { ThemePalette } from '@life-quest/core/designTokens';
import { useMobileLoginBonusStore } from '../stores/useMobileLoginBonusStore';
import { usePalette } from '../theme/usePalette';
import { useRewardEventTimers } from '../hooks/useRewardEventTimers';

const getPendingBonus = () => useMobileLoginBonusStore.getState().pendingBonus;

export function LoginBonusOverlay() {
    const pendingBonus = useMobileLoginBonusStore((state) => state.pendingBonus);
    const clearPendingBonus = useMobileLoginBonusStore((state) => state.clearPendingBonus);
    const { palette } = usePalette();
    const { width, fontScale } = useWindowDimensions();
    const compact = width < 360 || fontScale >= 1.5;
    const styles = createStyles(palette, compact);
    const { active, isCurrent } = useRewardEventTimers(pendingBonus, getPendingBonus);
    const dismiss = () => { if (isCurrent()) clearPendingBonus(); };

    if (!pendingBonus || !active) return null;

    return (
        <RootModal visible transparent animationType="fade" onRequestClose={dismiss}>
            <SafeAreaView style={styles.backdrop}>
                <Pressable accessible={false} importantForAccessibility="no" style={StyleSheet.absoluteFill} onPress={dismiss} />
                <View style={styles.card} accessibilityViewIsModal onAccessibilityEscape={dismiss}>
                    <ScrollView key={pendingBonus.date} style={styles.scroll} contentContainerStyle={styles.rewards}>
                        <Text accessibilityRole="header" style={styles.title}>ログインボーナス</Text>
                        <Text style={styles.streak}>連続ログイン{pendingBonus.streak}日目</Text>

                        <View style={styles.row}>
                            <Text style={styles.rowLabel}>⭐ 経験値</Text>
                            <Text style={[styles.rowValue, styles.xp]}>+{pendingBonus.xp} XP</Text>
                        </View>

                        {pendingBonus.chestLabel && (
                            <View style={styles.row}>
                                <Text style={styles.rowLabel}>🎁 特別報酬</Text>
                                <Text style={[styles.rowValue, styles.chest]}>{pendingBonus.chestLabel}</Text>
                            </View>
                        )}
                    </ScrollView>
                    <Pressable accessibilityRole="button" accessibilityLabel="ログインボーナスを閉じる" onPress={dismiss} style={styles.dismiss}>
                        <Text style={styles.hint}>タップして閉じる</Text>
                    </Pressable>
                </View>
            </SafeAreaView>
        </RootModal>
    );
}

function createStyles(palette: ThemePalette, compact: boolean) {
    return StyleSheet.create({
        backdrop: {
            flex: 1,
            backgroundColor: 'rgba(0, 0, 0, 0.7)',
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: 16,
            paddingVertical: 12,
        },
        card: {
            width: '100%',
            maxWidth: 360,
            maxHeight: '100%',
            borderRadius: 20,
            borderWidth: 2,
            borderColor: palette.accent.gold,
            backgroundColor: palette.bg.card,
            paddingHorizontal: compact ? 16 : 28,
            paddingVertical: compact ? 16 : 24,
        },
        scroll: { width: '100%', flexGrow: 0, flexShrink: 1 },
        rewards: { alignItems: 'center', gap: 10 },
        title: { color: palette.accent.gold, fontSize: 24, fontWeight: '800', textAlign: 'center' },
        streak: { color: palette.text.secondary, fontSize: 15, textAlign: 'center', marginBottom: 8 },
        row: {
            width: '100%',
            flexDirection: compact ? 'column' : 'row',
            alignItems: compact ? 'flex-start' : 'center',
            justifyContent: 'space-between',
            gap: 8,
            backgroundColor: palette.bg.secondary,
            borderRadius: 12,
            paddingHorizontal: 16,
            paddingVertical: 10,
        },
        rowLabel: { color: palette.text.secondary, fontSize: 13, maxWidth: '100%' },
        rowValue: { maxWidth: '100%', flexShrink: 1, fontWeight: '800', textAlign: compact ? 'left' : 'right' },
        xp: { color: palette.accent.emerald, fontSize: 15 },
        chest: { color: palette.accent.gold, fontSize: 13 },
        dismiss: { alignSelf: 'stretch', minHeight: 44, alignItems: 'center', justifyContent: 'center',
            marginTop: 12, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 12, backgroundColor: palette.bg.secondary },
        hint: { color: palette.text.secondary, fontSize: 13, textAlign: 'center' },
    });
}
