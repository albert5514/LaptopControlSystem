import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  SafeAreaView,
  StyleSheet,
  Text,
  View,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StatusBar,
  Alert,
  Animated,
  Switch,
  Dimensions,
  Platform,
} from 'react-native';

// ─── Theme ───────────────────────────────────────────────────────────────────
const COLORS = {
  bg: '#080C14',
  surface: '#0E1420',
  surfaceAlt: '#131B2A',
  border: '#1E2D45',
  borderGlow: '#1A6EFF33',
  primary: '#1A6EFF',
  primaryGlow: '#1A6EFF99',
  green: '#00E5A0',
  red: '#FF4D6A',
  amber: '#FFB020',
  gray: '#5A6880',
  white: '#E8F0FF',
  dim: '#8898AA',
  tabBg: '#0A1120',
};

type LogLine = { text: string; type: 'success' | 'error' | 'info' | 'system' | 'send' };
type TabName = 'dashboard' | 'terminal' | 'settings';

// ─── Quick Action Config ──────────────────────────────────────────────────────
const QUICK_ACTIONS = [
  { label: 'Shutdown', icon: '⏻', cmd: 'shutdown', color: '#FF4D6A', bg: '#2A0D12' },
  { label: 'Restart', icon: '↺', cmd: 'restart', color: '#FFB020', bg: '#2A1E05' },
  { label: 'Sleep', icon: '☽', cmd: 'sleep', color: '#1A6EFF', bg: '#091428' },
  { label: 'Files', icon: '📁', cmd: 'dir', color: '#00E5A0', bg: '#041A12' },
  { label: 'Vol +', icon: '🔊', cmd: 'vol_up', color: '#A855F7', bg: '#160C22' },
  { label: 'Vol -', icon: '🔉', cmd: 'vol_down', color: '#A855F7', bg: '#160C22' },
  { label: 'Bright +', icon: '☀', cmd: 'bright_up', color: '#F59E0B', bg: '#1F1505' },
  { label: 'Bright -', icon: '🌙', cmd: 'bright_down', color: '#F59E0B', bg: '#1F1505' },
];

// ─── Helpers ──────────────────────────────────────────────────────────────────
const classifyLog = (text: string): LogLine['type'] => {
  const t = text.trim();
  if (t.startsWith('[+]') || t.startsWith('Laptop:') && !t.includes('Error')) return 'success';
  if (t.startsWith('[!]') || t.includes('Error') || t.includes('error')) return 'error';
  if (t.startsWith('[*]')) return 'info';
  if (t.startsWith('>')) return 'send';
  if (t.startsWith('[-]')) return 'system';
  return 'info';
};

const logColor: Record<LogLine['type'], string> = {
  success: COLORS.green,
  error: COLORS.red,
  info: COLORS.amber,
  send: COLORS.primary,
  system: COLORS.gray,
};

// ─── Animated Pulse Dot ───────────────────────────────────────────────────────
const PulseDot = ({ connected }: { connected: boolean }) => {
  const scale = useRef(new Animated.Value(1)).current;
  const opacity = useRef(new Animated.Value(0.7)).current;

  useEffect(() => {
    if (connected) {
      const pulse = Animated.loop(
        Animated.sequence([
          Animated.parallel([
            Animated.timing(scale, { toValue: 1.7, duration: 900, useNativeDriver: true }),
            Animated.timing(opacity, { toValue: 0, duration: 900, useNativeDriver: true }),
          ]),
          Animated.parallel([
            Animated.timing(scale, { toValue: 1, duration: 0, useNativeDriver: true }),
            Animated.timing(opacity, { toValue: 0.7, duration: 0, useNativeDriver: true }),
          ]),
        ])
      );
      pulse.start();
      return () => pulse.stop();
    } else {
      scale.setValue(1);
      opacity.setValue(0.7);
    }
  }, [connected, scale, opacity]);

  const color = connected ? COLORS.green : COLORS.red;
  return (
    <View style={styles.dotWrapper}>
      {connected && (
        <Animated.View style={[styles.dotRing, { backgroundColor: color, transform: [{ scale }], opacity }]} />
      )}
      <View style={[styles.dot, { backgroundColor: color }]} />
    </View>
  );
};

// ─── Tab Bar ──────────────────────────────────────────────────────────────────
const TABS: { key: TabName; label: string; icon: string }[] = [
  { key: 'dashboard', label: 'Dashboard', icon: '⬡' },
  { key: 'terminal', label: 'Terminal', icon: '⌨' },
  { key: 'settings', label: 'Settings', icon: '⚙' },
];

// ─── App ──────────────────────────────────────────────────────────────────────
const App = () => {
  const [ipAddress, setIpAddress] = useState('192.168.1.5');
  const [port, setPort] = useState('8765');
  const [isConnected, setIsConnected] = useState(false);
  const [logs, setLogs] = useState<LogLine[]>([{ text: '[*] System ready. Waiting…', type: 'info' }]);
  const [cmdInput, setCmdInput] = useState('');
  const [activeTab, setActiveTab] = useState<TabName>('dashboard');
  const [autoReconnect, setAutoReconnect] = useState(false);
  const [fontSize, setFontSize] = useState(12);
  const [cmdHistory, setCmdHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const [latency, setLatency] = useState<number | null>(null);
  const [pingTs, setPingTs] = useState<number | null>(null);

  const ws = useRef<WebSocket | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  const pingTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const reconnectRef = useRef(false);

  reconnectRef.current = autoReconnect;

  // ── Logging ────────────────────────────────────────────────────────────────
  const addLog = useCallback((text: string) => {
    const type = classifyLog(text);
    setLogs(prev => [...prev, { text, type }]);
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
  }, []);

  // ── Connection ─────────────────────────────────────────────────────────────
  const startPing = useCallback(() => {
    if (pingTimer.current) clearInterval(pingTimer.current);
    pingTimer.current = setInterval(() => {
      if (ws.current?.readyState === WebSocket.OPEN) {
        setPingTs(Date.now());
        ws.current.send('ping');
      }
    }, 30000);
  }, []);

  const connectToServer = useCallback(() => {
    if (ws.current) ws.current.close();
    const url = `ws://${ipAddress}:${port}`;
    addLog(`[*] Connecting to ${url}…`);
    try {
      ws.current = new WebSocket(url);

      ws.current.onopen = () => {
        setIsConnected(true);
        addLog('[+] Connected to Laptop Ecosystem!');
        startPing();
      };

      ws.current.onmessage = (e) => {
        // Handle JSON responses from new server
        try {
          const parsed = JSON.parse(e.data);
          if (parsed.output === 'pong' && pingTs) {
            setLatency(Date.now() - pingTs);
            setPingTs(null);
            return;
          }
          const prefix = parsed.status === 'error' ? '[!]' : '[+]';
          addLog(`${prefix} ${parsed.output || e.data}`);
        } catch {
          // Legacy plain-text response
          if (e.data === 'pong' && pingTs) {
            setLatency(Date.now() - pingTs);
            setPingTs(null);
          } else {
            addLog(`Laptop: ${e.data}`);
          }
        }
      };

      ws.current.onerror = (e: any) => {
        addLog(`[!] Error: ${e.message ?? 'Connection error'}`);
      };

      ws.current.onclose = () => {
        setIsConnected(false);
        if (pingTimer.current) clearInterval(pingTimer.current);
        addLog('[-] Disconnected.');
        if (reconnectRef.current) {
          addLog('[*] Auto-reconnecting in 5 s…');
          setTimeout(() => connectToServer(), 5000);
        }
      };
    } catch (err) {
      addLog(`[!] Connection failed: ${err}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ipAddress, port, addLog, startPing]);

  useEffect(() => {
    return () => {
      if (pingTimer.current) clearInterval(pingTimer.current);
      ws.current?.close();
    };
  }, []);

  // ── Send Command ───────────────────────────────────────────────────────────
  const sendCommand = useCallback((command: string) => {
    if (!isConnected || !ws.current) {
      Alert.alert('Not Connected', 'Please connect to your laptop first.');
      return;
    }
    addLog(`> ${command}`);
    ws.current.send(command);
    setCmdHistory(h => {
      const next = [command, ...h.filter(c => c !== command)].slice(0, 20);
      return next;
    });
    setHistoryIdx(-1);
  }, [isConnected, addLog]);

  // ── History Navigation ─────────────────────────────────────────────────────
  const navigateHistory = (dir: 'up' | 'down') => {
    if (cmdHistory.length === 0) return;
    const next = dir === 'up'
      ? Math.min(historyIdx + 1, cmdHistory.length - 1)
      : Math.max(historyIdx - 1, -1);
    setHistoryIdx(next);
    setCmdInput(next === -1 ? '' : cmdHistory[next]);
  };

  const clearLogs = () => setLogs([{ text: '[*] Terminal cleared.', type: 'info' }]);

  // ── Render Tabs ────────────────────────────────────────────────────────────
  const renderDashboard = () => (
    <View style={{ flex: 1 }}>
      {/* Connection Panel */}
      <View style={styles.card}>
        <Text style={styles.cardLabel}>CONNECTION</Text>
        <View style={styles.connectionRow}>
          <TextInput
            style={[styles.input, { flex: 2, marginRight: 8 }]}
            value={ipAddress}
            onChangeText={setIpAddress}
            placeholder="Laptop IP"
            placeholderTextColor={COLORS.gray}
            keyboardType="numeric"
          />
          <TextInput
            style={[styles.input, { flex: 1, marginRight: 8 }]}
            value={port}
            onChangeText={setPort}
            placeholder="Port"
            placeholderTextColor={COLORS.gray}
            keyboardType="numeric"
          />
          <TouchableOpacity
            style={[styles.connectBtn, isConnected && styles.connectBtnActive]}
            onPress={connectToServer}
            activeOpacity={0.8}
          >
            <Text style={styles.connectBtnText}>{isConnected ? '↺' : '⚡'}</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Quick Actions Grid */}
      <Text style={styles.sectionLabel}>QUICK ACTIONS</Text>
      <View style={styles.grid}>
        {QUICK_ACTIONS.map(action => (
          <TouchableOpacity
            key={action.cmd}
            style={[styles.actionCard, { backgroundColor: action.bg, borderColor: action.color + '44' }]}
            onPress={() => sendCommand(action.cmd)}
            activeOpacity={0.75}
          >
            <Text style={[styles.actionIcon, { color: action.color }]}>{action.icon}</Text>
            <Text style={[styles.actionLabel, { color: action.color }]}>{action.label}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );

  const renderTerminal = () => (
    <View style={{ flex: 1 }}>
      {/* Terminal Header */}
      <View style={styles.terminalHeader}>
        <Text style={styles.terminalTitle}>⬡ TERMINAL</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Text style={styles.terminalCount}>{logs.length} lines</Text>
          <TouchableOpacity onPress={clearLogs} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <Text style={styles.clearBtn}>🗑</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Log Output */}
      <View style={styles.terminalBox}>
        <ScrollView ref={scrollRef} style={{ flex: 1 }}>
          {logs.map((log, i) => (
            <Text key={i} style={[styles.logText, { color: logColor[log.type], fontSize }]}>
              {log.text}
            </Text>
          ))}
        </ScrollView>
      </View>

      {/* Command Input */}
      <View style={styles.cmdRow}>
        <TouchableOpacity style={styles.histBtn} onPress={() => navigateHistory('up')}>
          <Text style={styles.histBtnText}>▲</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.histBtn} onPress={() => navigateHistory('down')}>
          <Text style={styles.histBtnText}>▼</Text>
        </TouchableOpacity>
        <TextInput
          style={styles.cmdInput}
          value={cmdInput}
          onChangeText={setCmdInput}
          placeholder="$ enter command…"
          placeholderTextColor={COLORS.gray}
          onSubmitEditing={() => {
            if (cmdInput.trim()) { sendCommand(cmdInput.trim()); setCmdInput(''); }
          }}
          returnKeyType="send"
          autoCapitalize="none"
          autoCorrect={false}
        />
        <TouchableOpacity
          style={styles.sendBtn}
          onPress={() => { if (cmdInput.trim()) { sendCommand(cmdInput.trim()); setCmdInput(''); } }}
          activeOpacity={0.8}
        >
          <Text style={styles.sendBtnText}>↵</Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  const renderSettings = () => (
    <ScrollView style={{ flex: 1 }}>
      <View style={styles.card}>
        <Text style={styles.cardLabel}>SERVER</Text>
        <View style={styles.settingRow}>
          <Text style={styles.settingKey}>IP Address</Text>
          <TextInput
            style={[styles.input, { flex: 1 }]}
            value={ipAddress}
            onChangeText={setIpAddress}
            placeholder="192.168.x.x"
            placeholderTextColor={COLORS.gray}
            keyboardType="numeric"
          />
        </View>
        <View style={styles.settingRow}>
          <Text style={styles.settingKey}>Port</Text>
          <TextInput
            style={[styles.input, { flex: 1 }]}
            value={port}
            onChangeText={setPort}
            placeholder="8765"
            placeholderTextColor={COLORS.gray}
            keyboardType="numeric"
          />
        </View>
        <View style={styles.settingRow}>
          <Text style={styles.settingKey}>Auto-Reconnect</Text>
          <Switch
            value={autoReconnect}
            onValueChange={setAutoReconnect}
            thumbColor={autoReconnect ? COLORS.green : COLORS.gray}
            trackColor={{ false: COLORS.border, true: COLORS.green + '44' }}
          />
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardLabel}>TERMINAL</Text>
        <View style={styles.settingRow}>
          <Text style={styles.settingKey}>Font Size</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <TouchableOpacity onPress={() => setFontSize(s => Math.max(10, s - 1))} style={styles.fsStepper}>
              <Text style={styles.fsStepperText}>−</Text>
            </TouchableOpacity>
            <Text style={styles.fsValue}>{fontSize}px</Text>
            <TouchableOpacity onPress={() => setFontSize(s => Math.min(18, s + 1))} style={styles.fsStepper}>
              <Text style={styles.fsStepperText}>+</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardLabel}>ABOUT</Text>
        <Text style={styles.aboutText}>Laptop Control System</Text>
        <Text style={styles.aboutSub}>WebSocket-based remote controller for Windows{'\n'}React Native 0.84 · Python WebSockets</Text>
      </View>
    </ScrollView>
  );

  // ── Root Layout ─────────────────────────────────────────────────────────────
  return (
    <SafeAreaView style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor={COLORS.bg} />

      {/* Header */}
      <View style={styles.header}>
        <View>
          <Text style={styles.headerTitle}>LAPTOP<Text style={styles.headerAccent}> CTRL</Text></Text>
          <Text style={styles.headerSub}>
            {isConnected ? `● ONLINE${latency != null ? ` · ${latency}ms` : ''}` : '○ OFFLINE'}
          </Text>
        </View>
        <PulseDot connected={isConnected} />
      </View>

      {/* Tab Content */}
      <View style={{ flex: 1 }}>
        {activeTab === 'dashboard' && renderDashboard()}
        {activeTab === 'terminal' && renderTerminal()}
        {activeTab === 'settings' && renderSettings()}
      </View>

      {/* Bottom Tab Bar */}
      <View style={styles.tabBar}>
        {TABS.map(tab => {
          const active = tab.key === activeTab;
          return (
            <TouchableOpacity
              key={tab.key}
              style={styles.tabItem}
              onPress={() => setActiveTab(tab.key)}
              activeOpacity={0.75}
            >
              <Text style={[styles.tabIcon, active && { color: COLORS.primary }]}>{tab.icon}</Text>
              <Text style={[styles.tabLabel, active && { color: COLORS.primary }]}>{tab.label}</Text>
              {active && <View style={styles.tabUnderline} />}
            </TouchableOpacity>
          );
        })}
      </View>
    </SafeAreaView>
  );
};

// ─── Styles ───────────────────────────────────────────────────────────────────
const { width } = Dimensions.get('window');
const CARD_GAP = 10;
const CARD_W = (width - 30 - CARD_GAP) / 4;

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },

  // Header
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  headerTitle: {
    color: COLORS.white,
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: 2,
  },
  headerAccent: { color: COLORS.primary },
  headerSub: {
    color: COLORS.dim,
    fontSize: 11,
    letterSpacing: 1,
    marginTop: 2,
  },

  // Pulse dot
  dotWrapper: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  dotRing: { position: 'absolute', width: 14, height: 14, borderRadius: 7 },
  dot: { width: 10, height: 10, borderRadius: 5 },

  // Cards / Sections
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 14,
    marginHorizontal: 15,
    marginTop: 14,
  },
  cardLabel: {
    color: COLORS.dim,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 2,
    marginBottom: 10,
  },
  sectionLabel: {
    color: COLORS.dim,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 2,
    marginHorizontal: 15,
    marginTop: 18,
    marginBottom: 10,
  },

  // Connection
  connectionRow: { flexDirection: 'row', alignItems: 'center' },
  input: {
    backgroundColor: COLORS.surfaceAlt,
    color: COLORS.white,
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
    fontSize: 13,
  },
  connectBtn: {
    backgroundColor: COLORS.surfaceAlt,
    width: 44,
    height: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  connectBtnActive: {
    borderColor: COLORS.primary,
    backgroundColor: COLORS.primary + '22',
  },
  connectBtnText: { fontSize: 20, color: COLORS.primary },

  // Action Grid
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 15,
    gap: CARD_GAP,
  },
  actionCard: {
    width: CARD_W,
    aspectRatio: 1,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  actionIcon: { fontSize: 22 },
  actionLabel: { fontSize: 10, fontWeight: '700', letterSpacing: 0.5 },

  // Terminal
  terminalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginHorizontal: 15,
    marginTop: 14,
    marginBottom: 8,
  },
  terminalTitle: { color: COLORS.primary, fontSize: 11, fontWeight: '700', letterSpacing: 2 },
  terminalCount: { color: COLORS.gray, fontSize: 11 },
  clearBtn: { fontSize: 16 },
  terminalBox: {
    flex: 1,
    backgroundColor: '#050810',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 12,
    marginHorizontal: 15,
    marginBottom: 10,
  },
  logText: {
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    fontSize: 12,
    marginBottom: 3,
    lineHeight: 18,
  },

  // Command Row
  cmdRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 15,
    marginBottom: 6,
    gap: 6,
  },
  histBtn: {
    backgroundColor: COLORS.surfaceAlt,
    width: 32,
    height: 38,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  histBtnText: { color: COLORS.dim, fontSize: 12 },
  cmdInput: {
    flex: 1,
    backgroundColor: COLORS.surfaceAlt,
    color: COLORS.white,
    padding: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    fontSize: 13,
  },
  sendBtn: {
    backgroundColor: COLORS.primary,
    width: 38,
    height: 38,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnText: { color: '#fff', fontSize: 18, fontWeight: '700', marginTop: -2 },

  // Settings
  settingRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    gap: 12,
  },
  settingKey: { color: COLORS.dim, fontSize: 13, flex: 1 },
  fsStepper: {
    backgroundColor: COLORS.surfaceAlt,
    width: 30,
    height: 30,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fsStepperText: { color: COLORS.white, fontSize: 16, fontWeight: '700' },
  fsValue: { color: COLORS.white, fontSize: 14, minWidth: 38, textAlign: 'center' },
  aboutText: { color: COLORS.white, fontSize: 15, fontWeight: '700', marginBottom: 6 },
  aboutSub: { color: COLORS.dim, fontSize: 12, lineHeight: 18 },

  // Tab Bar
  tabBar: {
    flexDirection: 'row',
    backgroundColor: COLORS.tabBg,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingBottom: Platform.OS === 'ios' ? 0 : 6,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    position: 'relative',
  },
  tabIcon: { fontSize: 16, color: COLORS.gray, marginBottom: 3 },
  tabLabel: { fontSize: 10, color: COLORS.gray, letterSpacing: 0.5 },
  tabUnderline: {
    position: 'absolute',
    bottom: 0,
    left: '20%',
    right: '20%',
    height: 2,
    backgroundColor: COLORS.primary,
    borderRadius: 2,
  },
});

export default App;