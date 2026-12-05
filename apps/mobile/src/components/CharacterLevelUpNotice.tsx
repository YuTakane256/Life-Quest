import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import type { ThemePalette } from '@life-quest/core/designTokens';
import { useRewardEventTimers } from '../hooks/useRewardEventTimers';
import { useMobileGameStore } from '../stores/useMobileGameStore';
import { usePalette } from '../theme/usePalette';

const getLastLevelUp = () => useMobileGameStore.getState().lastLevelUp;

/** The same confirmed level-up event can be viewed from either character or inventory. */
export function CharacterLevelUpNotice() {
    const event = useMobileGameStore((state) => state.lastLevelUp);
    const clear = useMobileGameStore((state) => state.clearLastLevelUp);
    const { palette } = usePalette();
    const { width, fontScale } = useWindowDimensions();
    const { active, isCurrent } = useRewardEventTimers(event, getLastLevelUp);
    if (!event || !active) return null;

    const compact = width < 360 || fontScale >= 1.5;
    const styles = createStyles(palette, compact);
    const gains = [
        ['攻撃', event.attackGain],
        ['防御', event.defenseGain],
        ['HP', event.hpGain],
    ] as const;
    const levelChange = `Lv.${event.fromLevel} → Lv.${event.toLevel}`;
    const gainSummary = gains.map(([label, amount]) => `${label} +${amount}`).join('、');
    const dismiss = () => { if (isCurrent()) clear(); };
    const closeButton = (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel="閉じる（レベルアップ通知）"
            onPress={dismiss}
            style={styles.close}
        >
            <Text style={styles.closeLabel}>閉じる</Text>
        </Pressable>
    );

    return (
        <View style={styles.card}>
            <Text style={styles.title} accessibilityElementsHidden importantForAccessibility="no">
                レベルアップ！
            </Text>
            {compact && closeButton}
            <View
                accessible
                accessibilityRole="alert"
                accessibilityLiveRegion="polite"
                accessibilityLabel={`レベルアップ！ Lv.${event.fromLevel}からLv.${event.toLevel}。 ${gainSummary}`}
                style={styles.details}
            >
                <Text style={styles.level}>{levelChange}</Text>
                <View style={styles.stats}>
                    {gains.map(([label, amount]) => (
                        <View key={label} style={styles.stat}>
                            <Text style={styles.statLabel}>{label}</Text>
                            <Text style={styles.statValue}>+{amount}</Text>
                        </View>
                    ))}
                </View>
            </View>
            {!compact && closeButton}
        </View>
    );
}

function createStyles(palette: ThemePalette, compact: boolean) {
    return StyleSheet.create({
        card: {
            gap: 10,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: palette.accent.emerald,
            backgroundColor: palette.bg.tertiary,
            padding: 12,
        },
        details: { gap: 8 },
        title: { color: palette.text.primary, fontSize: compact ? 14 : 16, fontWeight: '700' },
        level: { color: palette.text.secondary, fontSize: 14, fontWeight: '600' },
        stats: { gap: 6, flexDirection: 'row', flexWrap: 'wrap' },
        stat: {
            flexBasis: compact ? '100%' : undefined,
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'baseline',
            justifyContent: compact ? 'space-between' : 'flex-start',
            gap: 8,
            maxWidth: '100%',
            paddingHorizontal: 10,
            paddingVertical: 6,
            borderRadius: 8,
            backgroundColor: palette.bg.secondary,
        },
        statLabel: { color: palette.text.secondary, fontSize: 13, flexShrink: 1 },
        statValue: { color: palette.text.primary, fontSize: 14, fontWeight: '700', flexShrink: 1 },
        close: {
            alignSelf: compact ? 'stretch' : 'flex-end',
            minHeight: 44,
            minWidth: 44,
            justifyContent: 'center',
            alignItems: 'center',
            borderRadius: 8,
            paddingHorizontal: 12,
            paddingVertical: 8,
            backgroundColor: palette.bg.secondary,
        },
        closeLabel: { color: palette.text.secondary, fontSize: 14, fontWeight: '600', textAlign: 'center' },
    });
}
