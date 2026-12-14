import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import '../api/clicker_api.dart';
import '../native_bridge.dart';
import '../theme.dart';
import '../update_service.dart';
import '../widgets/neon.dart';

/// Parses `clicker://pair?u=URL&k=KEY` from the QR code shown by `pocketpc pair`.
({String url, String key, String beacon})? parsePairingLink(String raw) {
  final uri = Uri.tryParse(raw.trim());
  if (uri == null || uri.scheme != 'clicker' || uri.host != 'pair') return null;
  final url = uri.queryParameters['u'] ?? '';
  final key = uri.queryParameters['k'] ?? '';
  if (!url.startsWith('http') || key.isEmpty) return null;
  return (url: url, key: key, beacon: uri.queryParameters['b'] ?? '');
}

/// Opens the camera, scans the pairing QR, saves + tests the connection. Returns true when paired.
Future<bool> pairWithQr(BuildContext context, ClickerApi api) async {
  final result = await Navigator.of(context).push<({String url, String key, String beacon})>(
    MaterialPageRoute(builder: (_) => const PairScannerPage()),
  );
  if (result == null) return false;
  api.baseUrl = result.url;
  api.bearerToken = result.key;
  await NativeBridge.saveConfig(result.url, result.key);
  if (result.beacon.isNotEmpty) {
    api.beaconTopic = result.beacon;
    await NativeBridge.setPref('beacon', result.beacon);
  }
  try {
    await api.fetchOverview();
    if (context.mounted) toast(context, 'Connected to your PC ✨');
    HapticFeedback.heavyImpact();
    return true;
  } catch (e) {
    if (context.mounted) toast(context, 'Saved, but could not reach the PC: ${errorText(e)}');
    return true;
  }
}

class PairScannerPage extends StatefulWidget {
  const PairScannerPage({super.key});

  @override
  State<PairScannerPage> createState() => _PairScannerPageState();
}

class _PairScannerPageState extends State<PairScannerPage> {
  final MobileScannerController _controller = MobileScannerController(formats: const [BarcodeFormat.qrCode]);
  bool _done = false;
  String? _hint;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  void _onDetect(BarcodeCapture capture) {
    if (_done) return;
    for (final code in capture.barcodes) {
      final value = code.rawValue ?? '';
      final pairing = parsePairingLink(value);
      if (pairing != null) {
        _done = true;
        HapticFeedback.heavyImpact();
        Navigator.of(context).pop(pairing);
        return;
      }
      if (value.isNotEmpty) setState(() => _hint = 'That\'s not a Pocket PC code. Run  pocketpc pair  on your PC.');
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(backgroundColor: Colors.black, title: const Text('Scan to connect')),
      body: Stack(
        children: [
          MobileScanner(controller: _controller, onDetect: _onDetect),
          Center(
            child: Container(
              width: 250,
              height: 250,
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(28),
                border: Border.all(color: Neon.cyan, width: 3),
                boxShadow: Neon.glow(Neon.cyan, strength: 0.6, blur: 40),
              ),
            ),
          ),
          Positioned(
            left: 24,
            right: 24,
            bottom: 48,
            child: GlassCard(
              child: Column(
                children: [
                  const Text('On your PC run', textAlign: TextAlign.center, style: TextStyle(color: Neon.textMuted)),
                  const SizedBox(height: 6),
                  const Text('pocketpc pair', style: TextStyle(fontFamily: 'monospace', fontSize: 18, color: Neon.cyan, fontWeight: FontWeight.w700)),
                  const SizedBox(height: 6),
                  Text(_hint ?? 'and point your camera at the QR code.', textAlign: TextAlign.center, style: const TextStyle(color: Neon.textMuted)),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class SettingsScreen extends StatefulWidget {
  const SettingsScreen({
    super.key,
    required this.api,
    required this.updates,
    required this.onConfigChanged,
    required this.onUpdateAvailable,
  });

  final ClickerApi api;
  final UpdateService updates;
  final VoidCallback onConfigChanged;
  final VoidCallback onUpdateAvailable;

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  late final TextEditingController _urlCtrl = TextEditingController(text: widget.api.baseUrl);
  late final TextEditingController _tokenCtrl = TextEditingController(text: widget.api.bearerToken);
  bool _obscure = true;
  String _status = '';
  bool _statusOk = false;
  bool _testing = false;
  String _installedVersion = '';

  @override
  void initState() {
    super.initState();
    NativeBridge.getAppVersion().then((ver) {
      if (mounted) setState(() => _installedVersion = 'v${ver.versionName} (build ${ver.versionCode})');
    });
  }

  @override
  void dispose() {
    _urlCtrl.dispose();
    _tokenCtrl.dispose();
    super.dispose();
  }

  Future<void> _scan() async {
    final paired = await pairWithQr(context, widget.api);
    if (!paired || !mounted) return;
    setState(() {
      _urlCtrl.text = widget.api.baseUrl;
      _tokenCtrl.text = widget.api.bearerToken;
    });
    widget.onConfigChanged();
    await _test();
  }

  Future<void> _saveAndTest() async {
    var url = _urlCtrl.text.trim();
    if (url.isNotEmpty && !url.startsWith('http')) url = 'https://$url';
    widget.api.baseUrl = url;
    widget.api.bearerToken = _tokenCtrl.text.trim();
    await NativeBridge.saveConfig(widget.api.baseUrl, widget.api.bearerToken);
    widget.onConfigChanged();
    await _test();
  }

  Future<void> _test() async {
    setState(() {
      _testing = true;
      _status = 'Checking connection…';
      _statusOk = false;
    });
    try {
      final o = await widget.api.fetchOverview();
      if (!mounted) return;
      setState(() {
        _statusOk = true;
        _status = 'Connected to ${o.pcName}. Chrome ${o.chromeConnected ? 'connected' : 'offline'} · Agent: ${o.agentLabel}';
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _status = 'Not connected: ${errorText(e)}');
    } finally {
      if (mounted) setState(() => _testing = false);
    }
  }

  Future<void> _checkForUpdate() async {
    final updates = widget.updates;
    if (updates.state == UpdateState.ready) {
      updates.install();
      return;
    }
    if (updates.state == UpdateState.paused) {
      updates.download();
      return;
    }
    if (await updates.check()) widget.onUpdateAvailable();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Settings')),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 4, 16, 40),
        children: [
          GlassCard(
            gradientBorder: true,
            glow: Neon.cyan,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    const Icon(Icons.qr_code_scanner_rounded, color: Neon.cyan),
                    const SizedBox(width: 10),
                    Text('Connect your PC', style: Theme.of(context).textTheme.titleMedium),
                  ],
                ),
                const SizedBox(height: 8),
                Text('Run  pocketpc pair  on your PC and scan the code.', style: Theme.of(context).textTheme.bodySmall),
                const SizedBox(height: 14),
                NeonButton(label: 'Scan QR code', icon: Icons.qr_code_scanner_rounded, expand: true, onPressed: _scan),
              ],
            ),
          ),
          const SectionHeader('Or enter manually'),
          TextField(
            controller: _urlCtrl,
            keyboardType: TextInputType.url,
            decoration: const InputDecoration(labelText: 'PC address', hintText: 'https://pc.example.com', prefixIcon: Icon(Icons.link_rounded)),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _tokenCtrl,
            obscureText: _obscure,
            decoration: InputDecoration(
              labelText: 'Pocket PC key',
              helperText: 'Run  pocketpc auth-key  on your PC',
              prefixIcon: const Icon(Icons.key_rounded),
              suffixIcon: IconButton(
                icon: Icon(_obscure ? Icons.visibility_rounded : Icons.visibility_off_rounded),
                onPressed: () => setState(() => _obscure = !_obscure),
              ),
            ),
          ),
          const SizedBox(height: 14),
          OutlinedButton.icon(
            onPressed: _testing ? null : _saveAndTest,
            icon: _testing
                ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                : const Icon(Icons.check_circle_outline_rounded),
            label: const Text('Save & test'),
          ),
          if (_status.isNotEmpty) ...[
            const SizedBox(height: 12),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Padding(
                  padding: const EdgeInsets.only(top: 1),
                  child: PulseDot(color: _statusOk ? Neon.lime : Neon.pink, active: _statusOk, size: 7),
                ),
                Expanded(child: Text(_status, style: TextStyle(color: _statusOk ? Neon.text : Neon.pink, fontSize: 13))),
              ],
            ),
          ],
          const SectionHeader('Notifications'),
          _AlertsCard(api: widget.api),
          const SectionHeader('App'),
          GlassCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    const Icon(Icons.system_update_rounded, color: Neon.violet),
                    const SizedBox(width: 10),
                    Expanded(child: Text('App updates', style: Theme.of(context).textTheme.titleMedium)),
                    if (_installedVersion.isNotEmpty) Tag(_installedVersion),
                  ],
                ),
                const SizedBox(height: 8),
                Text('New versions come straight from your PC. Only the changed parts are downloaded.', style: Theme.of(context).textTheme.bodySmall),
                const SizedBox(height: 14),
                ListenableBuilder(
                  listenable: widget.updates,
                  builder: (context, _) {
                    final u = widget.updates;
                    final label = switch (u.state) {
                      UpdateState.ready => 'Install v${u.remoteVersion}',
                      UpdateState.available => 'Update to v${u.remoteVersion}',
                      UpdateState.downloading => 'Downloading in background…',
                      UpdateState.paused => 'Continue download',
                      UpdateState.checking => 'Checking…',
                      _ => 'Check for update',
                    };
                    return Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        OutlinedButton.icon(
                          onPressed: u.busy
                              ? null
                              : u.state == UpdateState.available
                                  ? widget.onUpdateAvailable
                                  : _checkForUpdate,
                          icon: Icon(u.state == UpdateState.ready ? Icons.system_update_rounded : Icons.download_rounded),
                          label: Text(label),
                        ),
                        if (u.state == UpdateState.downloading || u.state == UpdateState.paused) ...[
                          const SizedBox(height: 12),
                          ClipRRect(borderRadius: BorderRadius.circular(99), child: LinearProgressIndicator(value: u.progress, minHeight: 5)),
                        ],
                        if (u.message.isNotEmpty && u.state != UpdateState.idle) ...[
                          const SizedBox(height: 10),
                          Text(
                            u.message,
                            style: TextStyle(
                              fontSize: 13,
                              color: u.state == UpdateState.failed ? Neon.pink : u.state == UpdateState.paused ? Neon.amber : Neon.text,
                            ),
                          ),
                        ],
                      ],
                    );
                  },
                ),
              ],
            ),
          ),
          const SizedBox(height: 30),
          const Center(child: ClickerLogo(size: 46)),
          const SizedBox(height: 8),
          Center(child: Text('Pocket PC', style: Theme.of(context).textTheme.titleMedium)),
          Center(child: Text('Your PC, your browser, your AI.', style: Theme.of(context).textTheme.bodySmall)),
        ],
      ),
    );
  }
}

/// Turns phone notifications for briefings and approvals on or off, and checks Android lets them through.
class _AlertsCard extends StatefulWidget {
  const _AlertsCard({required this.api});

  final ClickerApi api;

  @override
  State<_AlertsCard> createState() => _AlertsCardState();
}

class _AlertsCardState extends State<_AlertsCard> with WidgetsBindingObserver {
  bool _on = true;
  bool _allowed = true;
  bool _battery = true;
  bool _sending = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _refresh();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  // Coming back from Android's settings: show the new state.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _refresh();
  }

  Future<void> _refresh() async {
    final on = (await NativeBridge.getPref('alertsEnabled') ?? '1') == '1';
    final allowed = await NativeBridge.notificationsAllowed();
    final battery = await NativeBridge.batteryUnrestricted();
    if (mounted) {
      setState(() {
        _on = on;
        _allowed = allowed;
        _battery = battery;
      });
    }
  }

  Future<void> _toggle(bool on) async {
    HapticFeedback.selectionClick();
    setState(() => _on = on);
    await NativeBridge.setPref('alertsEnabled', on ? '1' : '0');
    if (on) {
      if (widget.api.alertsTopic.isEmpty && widget.api.isConfigured) {
        try {
          await widget.api.fetchOverview();
        } catch (_) {}
      }
      await NativeBridge.requestNotifications();
      await NativeBridge.startAlerts();
    } else {
      await NativeBridge.stopAlerts();
    }
    _refresh();
  }

  Future<void> _test() async {
    setState(() => _sending = true);
    try {
      await widget.api.sendTestAlert();
      if (mounted) toast(context, 'Sent. It should pop up in a few seconds.');
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final muted = Theme.of(context).textTheme.bodySmall;
    Widget warning(String text, String action, VoidCallback onTap) => Padding(
          padding: const EdgeInsets.only(top: 12),
          child: Container(
            padding: const EdgeInsets.fromLTRB(12, 10, 6, 10),
            decoration: BoxDecoration(
              color: Neon.amber.withValues(alpha: 0.08),
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: Neon.amber.withValues(alpha: 0.4)),
            ),
            child: Row(
              children: [
                const Icon(Icons.warning_amber_rounded, color: Neon.amber, size: 19),
                const SizedBox(width: 10),
                Expanded(child: Text(text, style: const TextStyle(fontSize: 12.5, height: 1.35))),
                TextButton(onPressed: onTap, child: Text(action)),
              ],
            ),
          ),
        );
    return GlassCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              const Icon(Icons.notifications_active_rounded, color: Neon.cyan),
              const SizedBox(width: 10),
              Expanded(child: Text('Alerts on this phone', style: Theme.of(context).textTheme.titleMedium)),
              Switch(value: _on, onChanged: _toggle),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            'Get a notification when a briefing is ready, and when your agent needs your OK. You can approve or reject right from the notification. Alerts are encrypted with your key.',
            style: muted,
          ),
          if (_on && !_allowed)
            warning('Notifications are blocked for Pocket PC.', 'Allow', () async {
              await NativeBridge.requestNotifications();
              _refresh();
            }),
          if (_on && _allowed && !_battery)
            warning('Your phone may pause Pocket PC to save battery, and alerts can arrive late.', 'Fix', NativeBridge.requestBatteryUnrestricted),
          if (_on) ...[
            const SizedBox(height: 14),
            OutlinedButton.icon(
              onPressed: _sending || !widget.api.isConfigured ? null : _test,
              icon: _sending
                  ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                  : const Icon(Icons.notification_add_rounded),
              label: const Text('Send a test alert'),
            ),
          ],
        ],
      ),
    );
  }
}
