import 'dart:io';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';

import 'api/clicker_api.dart';
import 'native_bridge.dart';
import 'widgets/neon.dart' show errorText;

enum UpdateState { idle, checking, upToDate, available, downloading, paused, ready, failed }

/// App-wide updater. Lives as long as the app, so leaving the Settings page never stops a download.
/// Downloads continue where they stopped: after a dropped connection, a retry, or even an app restart.
class UpdateService extends ChangeNotifier {
  UpdateService(this.api);

  final ClickerApi api;

  static const _skipKey = 'update_skipped';
  static const _askAgainAfter = Duration(hours: 24);
  static const checkEvery = Duration(hours: 4);
  static const _filePrefix = 'pocket-pc-update-';

  UpdateState state = UpdateState.idle;
  String remoteVersion = '';
  int remoteCode = 0;
  List<String> notes = [];
  double? progress;
  String message = '';
  String installedVersion = '';
  DateTime? lastCheck;
  String? _apkPath;
  bool _pcHasIt = false;
  String? _webUrl;

  bool get busy => state == UpdateState.checking || state == UpdateState.downloading;

  void _set(UpdateState s, {String? msg, double? prog}) {
    state = s;
    if (msg != null) message = msg;
    progress = prog;
    notifyListeners();
  }

  Future<String> _apkFile() async => '${await NativeBridge.getCacheDir()}/$_filePrefix$remoteCode.apk';
  Future<String> _patchFile() async => '${await NativeBridge.getCacheDir()}/$_filePrefix$remoteCode.patch';

  /// 'ready' when this version is fully downloaded, 'partial' when a download can be continued, else 'none'.
  Future<String> localStatus() async {
    final apk = await _apkFile();
    if (await File(apk).exists()) return 'ready';
    if (await ClickerApi.partialSize(apk) > 0 || await ClickerApi.partialSize(await _patchFile()) > 0) return 'partial';
    return 'none';
  }

  /// Removes downloads that belong to other versions (or all of them when [keepCode] is null).
  Future<void> _cleanup({int? keepCode}) async {
    try {
      final dir = Directory(await NativeBridge.getCacheDir());
      await for (final f in dir.list()) {
        final name = f.path.split('/').last;
        final ours = name.startsWith(_filePrefix) || name.startsWith('clicker-update');
        if (!ours || f is! File) continue;
        if (keepCode != null && name.startsWith('$_filePrefix$keepCode.')) continue;
        await f.delete().catchError((_) => f);
      }
    } catch (_) {}
  }

  /// Returns true when a newer version is available. Asks both your PC and the website.
  Future<bool> check() async {
    if (busy) return state == UpdateState.available;
    if (state == UpdateState.ready || state == UpdateState.paused) return true;
    _set(UpdateState.checking, msg: 'Checking for updates…');
    lastCheck = DateTime.now();
    try {
      final local = await NativeBridge.getAppVersion();
      installedVersion = 'v${local.versionName}';
      // Split-per-ABI builds add 1000 × ABI to the version code (e.g. 2004 = arm64 build 4).
      final localCode = local.versionCode % 1000;
      final abi = (await NativeBridge.getInstalledApkInfo())?.abi;

      ({String versionName, int versionCode, bool apkAvailable, bool patchSupported, int sizeBytes, List<String> notes})? pc;
      if (api.isConfigured) {
        try {
          pc = await api.fetchAppVersion(abi: abi);
        } catch (_) {
          // PC unreachable: the website can still have the update.
        }
      }
      final web = await api.fetchWebsiteVersion(abi: abi);
      final pcCode = (pc != null && pc.apkAvailable) ? pc.versionCode : 0;
      final webCode = web?.versionCode ?? 0;
      final best = math.max(pcCode, webCode);
      if (best <= localCode) {
        if (pc == null && web == null) {
          _set(UpdateState.failed, msg: 'Could not check for updates. Check your internet connection.');
        } else {
          _set(UpdateState.upToDate, msg: 'You have the latest version ($installedVersion).');
          _cleanup();
        }
        return false;
      }
      _pcHasIt = pcCode == best;
      _webUrl = webCode == best ? web!.url : null;
      remoteCode = best;
      remoteVersion = _pcHasIt ? pc!.versionName : web!.versionName;
      notes = (_pcHasIt && pc!.notes.isNotEmpty) ? pc.notes : (web?.notes ?? const []);
      _cleanup(keepCode: remoteCode);
      _set(UpdateState.available, msg: 'Version $remoteVersion is ready to download.');
      return true;
    } catch (e) {
      _set(UpdateState.failed, msg: 'Could not check for updates: ${errorText(e)}');
      return false;
    }
  }

  /// "Later" on the popup: don't ask about this version again for a day.
  Future<void> skipForNow() async {
    await NativeBridge.setPref(_skipKey, '$remoteCode|${DateTime.now().toIso8601String()}');
  }

  Future<bool> shouldAsk() async {
    final raw = await NativeBridge.getPref(_skipKey);
    if (raw == null) return true;
    final parts = raw.split('|');
    if (parts.length != 2 || int.tryParse(parts[0]) != remoteCode) return true;
    final at = DateTime.tryParse(parts[1]);
    return at == null || DateTime.now().difference(at) > _askAgainAfter;
  }

  static String _mb(int bytes) => (bytes / 1048576).toStringAsFixed(1);

  void _report(int received, int total, {double scale = 1}) {
    final p = total > 0 ? received / total * scale : progress;
    _set(
      UpdateState.downloading,
      msg: total > 0 ? 'Downloading v$remoteVersion… ${_mb(received)} of ${_mb(total)} MB' : 'Downloading v$remoteVersion…',
      prog: p,
    );
  }

  /// Runs [run] again after a dropped connection. Each new try continues from what is already on the phone.
  Future<T> _withRetries<T>(Future<T> Function() run, {int attempts = 6}) async {
    var wait = const Duration(seconds: 2);
    for (var attempt = 1;; attempt++) {
      try {
        return await run();
      } catch (e) {
        if (attempt >= attempts) rethrow;
        _set(UpdateState.downloading, msg: 'Connection dropped. Continuing in ${wait.inSeconds}s…', prog: progress);
        await Future<void>.delayed(wait);
        // The PC may have moved to a new address in the meantime.
        final fresh = await api.findNewAddress();
        if (fresh != null) {
          api.baseUrl = fresh;
          api.onAddressChanged?.call(fresh);
        }
        if (wait.inSeconds < 16) wait *= 2;
        _set(UpdateState.downloading, msg: 'Continuing download…', prog: progress);
      }
    }
  }

  /// Downloads in the background and ends in [UpdateState.ready], or [UpdateState.paused] if the connection
  /// keeps failing. Calling it again continues from where it stopped.
  Future<void> download() async {
    if (state == UpdateState.downloading || state == UpdateState.ready) return;
    final apkFile = await _apkFile();
    if (await File(apkFile).exists()) {
      _apkPath = apkFile;
      _set(UpdateState.ready, msg: 'Update v$remoteVersion is ready to install.', prog: 1);
      return;
    }
    _set(UpdateState.downloading, msg: 'Downloading v$remoteVersion…', prog: progress ?? 0);
    try {
      final apkInfo = await NativeBridge.getInstalledApkInfo();
      var done = false;

      // 1) Small update from the PC: only the parts of the app that changed.
      if (_pcHasIt && apkInfo != null && apkInfo.entries.isNotEmpty) {
        try {
          final patchFile = await _patchFile();
          await _withRetries(
            () => api.downloadApkPatch(
              patchFile,
              abi: apkInfo.abi,
              entries: apkInfo.entries,
              onProgress: (r, t) => _report(r, t, scale: 0.9),
            ),
            attempts: 3,
          );
          _set(UpdateState.downloading, msg: 'Applying update…', prog: 0.95);
          await NativeBridge.applyApkPatch(patchFile, apkFile);
          await File(patchFile).delete().catchError((_) => File(patchFile));
          done = true;
        } catch (e) {
          debugPrint('Small update failed, downloading the full app: ${errorText(e)}');
        }
      }

      // 2) Full app from the website (fast CDN), 3) or from the PC.
      if (!done && _webUrl != null) {
        try {
          await _withRetries(() => api.downloadResumable(_webUrl!, apkFile, withAuth: false, onProgress: _report));
          done = true;
        } catch (e) {
          if (!_pcHasIt) rethrow;
          debugPrint('Website download failed, trying the PC: ${errorText(e)}');
        }
      }
      if (!done) {
        await _withRetries(() => api.downloadApk(apkFile, abi: apkInfo?.abi, onProgress: _report));
      }

      _apkPath = apkFile;
      _set(UpdateState.ready, msg: 'Update v$remoteVersion is ready to install.', prog: 1);
    } catch (e) {
      final kept = await ClickerApi.partialSize(apkFile);
      if (kept > 0) {
        _set(UpdateState.paused, msg: 'Update paused at ${_mb(kept)} MB. It will continue from there.', prog: progress);
      } else {
        _set(UpdateState.failed, msg: 'Update failed: ${errorText(e)}');
      }
    }
  }

  Future<void> install() async {
    final path = _apkPath;
    if (path == null) return;
    try {
      await NativeBridge.installApk(path);
    } catch (e) {
      _set(UpdateState.failed, msg: 'Could not open the installer: ${errorText(e)}');
    }
  }
}
