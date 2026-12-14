import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import '../api/clicker_api.dart';
import '../native_bridge.dart';
import '../theme.dart';
import '../widgets/neon.dart';

/// Parses `clicker://pair?u=URL&k=KEY` from the QR code shown by `clicker pair`.
({String url, String key})? parsePairingLink(String raw) {
  final uri = Uri.tryParse(raw.trim());
  if (uri == null || uri.scheme != 'clicker' || uri.host != 'pair') return null;
  final url = uri.queryParameters['u'] ?? '';
  final key = uri.queryParameters['k'] ?? '';
  if (!url.startsWith('http') || key.isEmpty) return null;
  return (url: url, key: key);
}

/// Opens the camera, scans the pairing QR, saves + tests the connection. Returns true when paired.
Future<bool> pairWithQr(BuildContext context, ClickerApi api) async {
  final result = await Navigator.of(context).push<({String url, String key})>(
    MaterialPageRoute(builder: (_) => const PairScannerPage()),
  );
  if (result == null) return false;
  api.baseUrl = result.url;
  api.bearerToken = result.key;
  await NativeBridge.saveConfig(result.url, result.key);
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
      if (value.isNotEmpty) setState(() => _hint = 'That\'s not a Clicker code. Run  clicker pair  on your PC.');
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
                  const Text('clicker pair', style: TextStyle(fontFamily: 'monospace', fontSize: 18, color: Neon.cyan, fontWeight: FontWeight.w700)),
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
  const SettingsScreen({super.key, required this.api, required this.onConfigChanged});

  final ClickerApi api;
  final VoidCallback onConfigChanged;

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
  String _updateStatus = '';
  double? _downloadProgress;
  bool _updating = false;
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

  Future<void> _checkAndInstallUpdate() async {
    if (_updating) return;
    setState(() {
      _updating = true;
      _downloadProgress = null;
      _updateStatus = 'Checking for updates…';
    });
    try {
      final localVer = await NativeBridge.getAppVersion();
      final apkInfo = await NativeBridge.getInstalledApkInfo();
      final remote = await widget.api.fetchAppVersion(abi: apkInfo?.abi);
      if (!remote.apkAvailable) {
        if (mounted) setState(() => _updateStatus = 'No app update on your PC yet.');
        return;
      }
      // Split-per-ABI builds add 1000 × ABI to the version code (e.g. 2004 = arm64 build 4).
      if (remote.versionCode <= localVer.versionCode % 1000) {
        if (mounted) setState(() => _updateStatus = 'You have the latest version (v${localVer.versionName}).');
        return;
      }
      final cacheDir = await NativeBridge.getCacheDir();
      final apkFile = '$cacheDir/clicker-update.apk';
      var patchedOk = false;

      if (remote.patchSupported && apkInfo != null && apkInfo.entries.isNotEmpty) {
        try {
          if (mounted) setState(() => _updateStatus = 'Downloading v${remote.versionName} (only what changed)…');
          final patchFile = '$cacheDir/clicker-update.patch';
          final stats = await widget.api.downloadApkPatch(
            patchFile,
            abi: apkInfo.abi,
            entries: apkInfo.entries,
            onProgress: (received, total) {
              if (mounted && total > 0) setState(() => _downloadProgress = received / total);
            },
          );
          if (mounted) setState(() => _updateStatus = 'Applying update (${(stats.patchBytes / 1048576).toStringAsFixed(1)} MB)…');
          await NativeBridge.applyApkPatch(patchFile, apkFile);
          patchedOk = true;
        } catch (_) {
          patchedOk = false;
        }
      }

      if (!patchedOk) {
        if (mounted) {
          setState(() {
            _downloadProgress = null;
            _updateStatus = 'Downloading v${remote.versionName}…';
          });
        }
        await widget.api.downloadApk(
          apkFile,
          abi: apkInfo?.abi,
          onProgress: (received, total) {
            if (mounted && total > 0) setState(() => _downloadProgress = received / total);
          },
        );
      }
      if (mounted) {
        setState(() {
          _downloadProgress = 1;
          _updateStatus = 'Ready! Opening the installer…';
        });
      }
      await NativeBridge.installApk(apkFile);
    } catch (e) {
      if (mounted) setState(() => _updateStatus = 'Update failed: ${errorText(e)}');
    } finally {
      if (mounted) setState(() => _updating = false);
    }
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
                Text('Run  clicker pair  on your PC and scan the code.', style: Theme.of(context).textTheme.bodySmall),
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
              labelText: 'Clicker key',
              helperText: 'Run  clicker auth-key  on your PC',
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
                OutlinedButton.icon(
                  onPressed: _updating ? null : _checkAndInstallUpdate,
                  icon: const Icon(Icons.download_rounded),
                  label: const Text('Check for update'),
                ),
                if (_downloadProgress != null) ...[
                  const SizedBox(height: 12),
                  ClipRRect(borderRadius: BorderRadius.circular(99), child: LinearProgressIndicator(value: _downloadProgress, minHeight: 5)),
                ],
                if (_updateStatus.isNotEmpty) ...[
                  const SizedBox(height: 10),
                  Text(_updateStatus, style: const TextStyle(fontSize: 13)),
                ],
              ],
            ),
          ),
          const SizedBox(height: 30),
          const Center(child: ClickerLogo(size: 46)),
          const SizedBox(height: 8),
          Center(child: Text('Clicker', style: Theme.of(context).textTheme.titleMedium)),
          Center(child: Text('Your PC, your browser, your AI.', style: Theme.of(context).textTheme.bodySmall)),
        ],
      ),
    );
  }
}
