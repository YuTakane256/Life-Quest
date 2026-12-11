import { blocksBattleStart } from '@life-quest/core/battleResultRecovery';
import { battleResultRecovery } from '../platform/battleResultRecovery';
import { hasVisibleRootModal } from '../platform/rootModalPresence';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useFocusEffect } from 'expo-router';
import { AccessibilityInfo, Alert, AppState, FlatList, Image, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LAYOUT_TOKENS, type ThemePalette } from '@life-quest/core/designTokens';
import { TAB_SCREEN_EDGES } from '../theme/layout';
import {
    MAP_CONFIG,
    getMapForStage,
    getMapStages,
    isMapUnlocked,
    hasPendingBattleResult,
    type BattleAction,
    type BattleActors,
    type StageDefinition,
} from '@life-quest/core/battle';
import { useBattleStart } from '../hooks/useBattleStart';
import { useMobileGameStore } from '../stores/useMobileGameStore';
import { usePalette } from '../theme/usePalette';
import { useBattleResult } from '../hooks/useBattleResult';
import { MapOverview, MapStageCard } from '../components/MapOverview';
import { getBattleImage, getMapImage } from '../assets/mapImages';
import { BattleOverview } from '../components/BattleOverview';
import { useAutomaticBattle } from '../hooks/useAutomaticBattle';
import { getBattleResultView } from './battleScreenModel';

const SAVED_RESULT_SEND_FAILURE = '戦闘結果の送信に失敗しました。';

export default function MapScreen() {
    const character = useMobileGameStore((state) => state.character);
    const battleProgress = useMobileGameStore((state) => state.battleProgress);
    const activeBattle = useMobileGameStore((state) => state.activeBattle);
    const hasHydrated = useMobileGameStore((state) => state.hasHydrated);
    const performBattleAction = useMobileGameStore((state) => state.performBattleAction);
    const clearActiveBattle = useMobileGameStore((state) => state.clearActiveBattle);
    const { resolveState, failure: resultFailure, granted, retry: retryResolve } = useBattleResult();
    const recovery = useSyncExternalStore(battleResultRecovery.subscribe, battleResultRecovery.getState);
    const recoveryBlocksStart = blocksBattleStart(recovery);
    const recoveryBlocked = recovery.phase === 'blocked';
    const recoverySending = recovery.phase === 'sending';
    const showRecovery = recoveryBlocked || (recovery.pending !== null && recovery.pending.attemptId !== activeBattle?.battleAttemptId);
    const recoveryActionLabel = recoveryBlocked ? '保存データを再確認する' : '保存した戦闘結果を再送する';
    let recoveryMessage = '保存した戦闘結果を再送できます。';
    if (recoveryBlocked) recoveryMessage = '保存した戦闘結果を読み込めませんでした。';
    else if (recoverySending) recoveryMessage = '保存した戦闘結果を送信中…';
    else if (recovery.phase === 'failed') recoveryMessage = `${SAVED_RESULT_SEND_FAILURE}同じ結果を再送できます。`;

    const { palette } = usePalette();
    const styles = useMemo(() => createStyles(palette), [palette]);
    const { width, fontScale } = useWindowDimensions();
    const compactMap = width < 360 || fontScale >= 1.5;
    const areaColumns = fontScale >= 2.4 ? 1 : compactMap ? 2 : 4;

    const [selectedMapId, setSelectedMapId] = useState(() => getMapForStage(battleProgress.currentStage).id);
    const [notice, setNotice] = useState<string | null>(null);
    // The keyed list resets scrolling on a result; expanded logs belong to the attempt.
    const [expandedLog, setExpandedLog] = useState<{ actors: BattleActors; start: number } | null>(null);
    const expandedLogStart = expandedLog && expandedLog.actors === activeBattle?.actors ? expandedLog.start : null;
    const changeLogStart = (start: number | null) => {
        if (!activeBattle || useMobileGameStore.getState().activeBattle?.actors !== activeBattle.actors) return;
        setExpandedLog(start === null ? null : { actors: activeBattle.actors, start });
    };
    const { isStarting: busy, feedback: startFeedback, startStage, retry: retryStart, clearError: clearStartError } = useBattleStart();
    useAutomaticBattle(activeBattle, hasHydrated && !busy);

    let failureSource: object | null = null;
    let failureAnnouncement: string | null = null;
    if (hasHydrated && showRecovery && (recoveryBlocked || recovery.phase === 'failed')) {
        failureSource = recovery;
        failureAnnouncement = recoveryBlocked
            ? `${recoveryMessage}「保存データを再確認」で読み込み直せます。`
            : `${SAVED_RESULT_SEND_FAILURE}「再送する」で同じ結果を送れます。`;
    } else if (hasHydrated && startFeedback?.phase === 'failed') {
        failureSource = startFeedback;
        const retryHint = startFeedback.canRetry && !recoveryBlocksStart ? '画面下の「再試行」でやり直せます。' : '';
        failureAnnouncement = `ステージ ${startFeedback.stage} の開始に失敗。${startFeedback.message}${retryHint}`;
    } else if (hasHydrated && resultFailure && activeBattle && activeBattle.state.outcome !== 'ongoing') {
        const result = getBattleResultView({
            outcome: activeBattle.state.outcome, rewardMode: activeBattle.rewardMode,
            attemptId: activeBattle.battleAttemptId, resolveState, granted, xpReward: activeBattle.actors.enemy.xpReward,
            stage: activeBattle.stage, busy,
        });
        if (result.canResend) {
            failureSource = resultFailure;
            failureAnnouncement = `${result.message}結果欄の「再送」で同じ結果を送れます。`;
        }
    }
    useBattleFailureAnnouncement(failureSource, failureAnnouncement);
    const listRef = useRef<FlatList<StageDefinition>>(null);
    const requestedMap = MAP_CONFIG.find((map) => map.id === selectedMapId) ?? MAP_CONFIG[0];
    // A restored account can have less progress than the previously selected area.
    const selectedArea = isMapUnlocked(requestedMap, battleProgress.maxClearedStage, battleProgress.battleUnlocked)
        ? requestedMap : MAP_CONFIG[0];

    const handleStart = (stage: number) => {
        if (recoveryBlocksStart) return;
        if (activeBattle && hasPendingBattleResult(activeBattle.state.outcome, activeBattle.rewardMode, activeBattle.battleAttemptId)) return;
        setNotice(null);
        if (!battleProgress.battleUnlocked) {
            setNotice('青色の宝箱を開封するとマップバトルが解放されます');
            return;
        }
        void startStage(stage);
    };

    const handleAction = (action: BattleAction) => {
        performBattleAction(action);
    };
    const handleMap = () => {
        if (activeBattle && hasPendingBattleResult(activeBattle.state.outcome, activeBattle.rewardMode, activeBattle.battleAttemptId)) return;
        if (activeBattle) setSelectedMapId(getMapForStage(activeBattle.stage).id);
        clearActiveBattle();
        setNotice(null);
        clearStartError();
        listRef.current?.scrollToOffset({ offset: 0, animated: false });
    };

    if (!hasHydrated) {
        return (
            <SafeAreaView edges={TAB_SCREEN_EDGES} style={styles.safeArea}>
                <View style={styles.loading}>
                    <Text style={styles.loadingText}>保存データを読み込み中…</Text>
                </View>
            </SafeAreaView>
        );
    }

    return (
        <View style={styles.safeArea}>
            <Image source={activeBattle ? getBattleImage(getMapForStage(activeBattle.stage).theme) : getMapImage(selectedArea.theme)}
                style={[styles.background, activeBattle && { opacity: 0.5 }]} resizeMode="cover"
                accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
            <SafeAreaView edges={TAB_SCREEN_EDGES} style={styles.screen}>
                {/* Reset map/combat/result viewports, not on every turn. */}
                <FlatList
                    key={activeBattle ? `battle-${activeBattle.stage}-${activeBattle.state.outcome}` : `map-${selectedArea.id}`}
                    ref={listRef}
                    data={activeBattle || !battleProgress.battleUnlocked ? [] : getMapStages(selectedArea)}
                    keyExtractor={(stage) => String(stage.stage)}
                    ListHeaderComponent={(
                        <View style={styles.headerContent}>
                            {showRecovery && (
                                <View style={styles.notice}>
                                    <Text style={styles.recoveryMessage} accessibilityLiveRegion="polite">{recoveryMessage}</Text>
                                    <View style={[styles.recoveryActions, compactMap && styles.stackedRecoveryActions]}>
                                        <Pressable accessibilityRole="button" disabled={recoverySending} accessibilityState={{ disabled: recoverySending }}
                                            accessibilityLabel={recoveryActionLabel}
                                            style={({ pressed }) => [styles.recoveryButton, styles.recoveryRetry, (pressed || recoverySending) && styles.muted]}
                                            onPress={() => {
                                                if (recoveryBlocked) void battleResultRecovery.load();
                                                else if (recovery.pending) void battleResultRecovery.retry(recovery.pending);
                                            }}>
                                            <Text style={[styles.recoveryButtonText, styles.recoveryRetryText]}>
                                                {recoveryBlocked ? '保存データを再確認' : '再送する'}
                                            </Text>
                                        </Pressable>
                                        {battleResultRecovery.canDiscard(recovery) && (
                                            <Pressable accessibilityRole="button"
                                                style={({ pressed }) => [styles.recoveryButton, styles.recoveryDiscard, pressed && styles.muted]}
                                                onPress={() => Alert.alert('端末に残った戦闘結果を破棄しますか？', '未送信の報酬は受け取れなくなります。', [
                                                    { text: 'キャンセル', style: 'cancel' },
                                                    { text: '破棄する', style: 'destructive', onPress: () => {
                                                        void battleResultRecovery.discard(recovery).then((discarded) => {
                                                            if (!discarded) void battleResultRecovery.load();
                                                        });
                                                    } },
                                                ])}>
                                                <Text style={styles.recoveryButtonText}>保存した結果を破棄する</Text>
                                            </Pressable>
                                        )}
                                    </View>
                                </View>
                            )}
                            {!activeBattle && (battleProgress.battleUnlocked ? (
                                <MapOverview selectedMap={selectedArea} maxClearedStage={battleProgress.maxClearedStage}
                                    battleUnlocked={battleProgress.battleUnlocked} areaColumns={areaColumns} onSelect={setSelectedMapId} />
                            ) : (
                                <View style={styles.lockedMap}>
                                    <Text style={styles.lockedIcon}>🔒</Text>
                                    <Text style={styles.sectionTitle}>マップ未解放</Text>
                                    <Text style={styles.mutedText}>タスクを5つ消化して青色の宝箱を{'\n'}手に入れると解放されます！</Text>
                                </View>
                            ))}

                            {notice && (
                                <View style={styles.notice}>
                                    <Text style={styles.noticeText} accessibilityLiveRegion="polite">{notice}</Text>
                                </View>
                            )}

                            {activeBattle && (
                                <BattleOverview battle={activeBattle} avatar={character.avatar} busy={busy}
                                    resolveState={resolveState} granted={granted} onAction={handleAction}
                                    expandedLogStart={expandedLogStart} onLogStartChange={changeLogStart}
                                    onStart={(stage) => void handleStart(stage)} onMap={handleMap} onRetryResolve={retryResolve} />
                            )}

                        </View>
                    )}
                    renderItem={({ item }) => (
                        <MapStageCard
                            stage={item}
                            currentStage={battleProgress.currentStage}
                            maxClearedStage={battleProgress.maxClearedStage}
                            battleUnlocked={battleProgress.battleUnlocked}
                            busy={busy || recoveryBlocksStart}
                            stacked={compactMap}
                            onStart={() => void handleStart(item.stage)}
                        />
                    )}
                    style={styles.list}
                    contentContainerStyle={styles.listContent}
                />
                {startFeedback && (
                    <View style={styles.startFeedbackBar}>
                        <View style={styles.startFeedbackContent}>
                            <ScrollView style={styles.startFeedbackScroll} contentContainerStyle={styles.startFeedbackCopy}
                                alwaysBounceVertical={false}>
                                <Text style={styles.startFeedbackTitle} accessibilityLiveRegion="polite">
                                    {startFeedback.phase === 'starting'
                                        ? `ステージ ${startFeedback.stage} を開始中…`
                                        : `ステージ ${startFeedback.stage} の開始に失敗`}
                                </Text>
                                {startFeedback.phase === 'failed' && (
                                    <Text style={styles.recoveryMessage}>{startFeedback.message}</Text>
                                )}
                            </ScrollView>
                            {startFeedback.phase === 'failed' && startFeedback.canRetry && (
                                <Pressable
                                    accessibilityRole="button"
                                    accessibilityLabel="バトル開始を再試行する"
                                    accessibilityHint={`ステージ ${startFeedback.stage}`}
                                    accessibilityState={{ disabled: recoveryBlocksStart }}
                                    disabled={recoveryBlocksStart}
                                    onPress={() => void retryStart()}
                                    style={({ pressed }) => [styles.recoveryButton, styles.recoveryRetry, styles.startFeedbackRetry,
                                        (pressed || recoveryBlocksStart) && styles.muted]}
                                >
                                    <Text style={[styles.recoveryButtonText, styles.recoveryRetryText]}>再試行</Text>
                                </Pressable>
                            )}
                        </View>
                    </View>
                )}
            </SafeAreaView>
        </View>
    );
}

function useBattleFailureAnnouncement(source: object | null, message: string | null) {
    const focused = useRef(false);
    const previous = useRef({ source, message });
    useFocusEffect(useCallback(() => {
        focused.current = true;
        return () => { focused.current = false; };
    }, []));

    useEffect(() => {
        const changed = previous.current.source !== source || previous.current.message !== message;
        // Consume the change even off-screen so returning to the map does not replay an old failure.
        previous.current = { source, message };
        if (changed && message && focused.current && Platform.OS === 'ios'
            && AppState.currentState === 'active' && !hasVisibleRootModal()) {
            AccessibilityInfo.announceForAccessibility(message);
        }
    }, [source, message]);
}

function createStyles(palette: ThemePalette) {
    return StyleSheet.create({
        safeArea: { flex: 1, backgroundColor: palette.bg.primary },
        screen: { flex: 1 },
        list: { flex: 1 },
        loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
        loadingText: { color: palette.text.secondary, fontSize: 14 },
        listContent: { paddingHorizontal: LAYOUT_TOKENS.page.detailHorizontal, paddingTop: LAYOUT_TOKENS.page.top, paddingBottom: 36, width: "100%", maxWidth: LAYOUT_TOKENS.page.maxWidth, alignSelf: "center" },
        background: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', opacity: 0.35 },
        lockedMap: { paddingVertical: 80, alignItems: "center", gap: 8 },
        lockedIcon: { fontSize: 40, padding: 16, backgroundColor: palette.bg.card, borderRadius: 16 },
        headerContent: { gap: 0 },
        mutedText: { color: palette.text.muted, fontSize: 12, lineHeight: 17 },
        sectionTitle: { color: palette.text.primary, fontSize: 15, fontWeight: '800' },
        muted: { opacity: 0.45 },
        notice: { marginBottom: 16, borderRadius: 8, borderWidth: 1, borderColor: palette.border.active, backgroundColor: palette.bg.secondary, padding: 12, gap: 8 },
        noticeText: { color: palette.text.secondary, fontSize: 13, lineHeight: 18 },
        recoveryMessage: { color: palette.text.primary, fontSize: 14, lineHeight: 20 },
        recoveryActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
        stackedRecoveryActions: { flexDirection: 'column', flexWrap: 'nowrap' },
        recoveryButton: { minWidth: 44, minHeight: 44, maxWidth: '100%', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
        recoveryRetry: { backgroundColor: palette.accent.primary },
        recoveryDiscard: { backgroundColor: palette.bg.card, borderWidth: 1, borderColor: palette.border.default },
        recoveryButtonText: { color: palette.text.primary, fontSize: 12, lineHeight: 18, fontWeight: '800', textAlign: 'center' },
        recoveryRetryText: { color: '#fff' },
        startFeedbackBar: { maxHeight: '66%', backgroundColor: palette.bg.secondary, borderTopWidth: 1, borderColor: palette.border.default },
        startFeedbackContent: { width: '100%', maxWidth: LAYOUT_TOKENS.page.maxWidth,
            alignSelf: 'center', flexShrink: 1, paddingHorizontal: LAYOUT_TOKENS.page.detailHorizontal, paddingVertical: 12, gap: 8 },
        startFeedbackScroll: { flexGrow: 0, flexShrink: 1 },
        startFeedbackCopy: { gap: 8 },
        startFeedbackRetry: { flexShrink: 0 },
        startFeedbackTitle: { color: palette.text.primary, fontSize: 14, lineHeight: 20, fontWeight: '800' },
    });
}
