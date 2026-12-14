import 'dart:io';

import 'package:flutter/foundation.dart';

import 'api/clicker_api.dart';
import 'native_bridge.dart';
import 'widgets/neon.dart' show errorText;

enum UpdateState { idle, checking, upToDate, available, downloading, ready, failed }

/// App-wide updater. Lives as long as the app, so leaving the Settings page never stops a download.
class UpdateService extends ChangeNotifier {
  UpdateService(this.api);

  final ClickerApi api;

  static const _skipKey = 'update_skipped';
  static const _askAgainAfter = Duration(hours: 24);
  static const checkEvery = Duration(hours: 4);

  UpdateState state = UpdateState.idle;
  String remoteVersion = '';
  int remoteCode = 0;
  List<String> notes = [];
  double? progress;
  String message = '';
  String installedVersion = '';
  DateTime? lastCheck;
  String? _apkPath;

  bool get busy => state == UpdateState.checking || state == UpdateState.downloading;

  void _set(UpdateState s, {String? msg, double? prog}) {
    state = s;
    if (msg != null) message = msg;
    progress = prog;
    notifyListeners();
  }

  /// Returns true when a newer version is available.
  Future<bool> check() async {
    if (busy || !api.isConfigured) return state == UpdateState.available;
    if (state == UpdateState.ready) return true;
    _set(UpdateState.checking, msg: 'Checking for updates…');
    lastCheck = DateTime.now();
    try {
      final local = await NativeBridge.getAppVersion();
      installedVersion = 'v${local.versionName}';
      final apkInfo = await NativeBridge.getInstalledApkInfo();
      final remote = await api.fetchAppVersion(abi: apkInfo?.abi);
      // Split-per-ABI builds add 1000 × ABI to the version code (e.g. 2004 = arm64 build 4).
      if (!remote.apkAvailable || remote.versionCode <= local.versionCode % 1000) {
        _set(UpdateState.upToDate, msg: 'You have the latest version ($installedVersion).');
        return false;
      }
      remoteVersion = remote.versionName;
      remoteCode = remote.versionCode;
      notes = remote.notes;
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

  /// Downloads in the background (only the changed parts when possible). Ends in [UpdateState.ready].
  Future<void> download() async {
    if (state == UpdateState.downloading || state == UpdateState.ready) return;
    _set(UpdateState.downloading, msg: 'Downloading v$remoteVersion…', prog: 0);
    try {
      final apkInfo = await NativeBridge.getInstalledApkInfo();
      final cacheDir = await NativeBridge.getCacheDir();
      final apkFile = '$cacheDir/clicker-update.apk';
      String? patchError;

      if (apkInfo != null && apkInfo.entries.isNotEmpty) {
        try {
          final patchFile = '$cacheDir/clicker-update.patch';
          final stats = await api.downloadApkPatch(
            patchFile,
            abi: apkInfo.abi,
            entries: apkInfo.entries,
            onProgress: (received, total) {
              if (total > 0) _set(UpdateState.downloading, prog: received / total * 0.9);
            },
          );
          _set(UpdateState.downloading, msg: 'Applying update (${(stats.patchBytes / 1048576).toStringAsFixed(1)} MB)…', prog: 0.95);
          await NativeBridge.applyApkPatch(patchFile, apkFile);
          await File(patchFile).delete().catchError((_) => File(patchFile));
        } catch (e) {
          patchError = errorText(e);
          debugPrint('Small update failed, downloading the full app: $patchError');
        }
      } else {
        patchError = 'installed app could not be read';
      }

      if (patchError != null) {
        _set(UpdateState.downloading, msg: 'Downloading full app v$remoteVersion…', prog: 0);
        await api.downloadApk(
          apkFile,
          abi: apkInfo?.abi,
          onProgress: (received, total) {
            if (total > 0) _set(UpdateState.downloading, prog: received / total);
          },
        );
      }

      _apkPath = apkFile;
      _set(UpdateState.ready, msg: 'Update v$remoteVersion is ready to install.', prog: 1);
    } catch (e) {
      _set(UpdateState.failed, msg: 'Update failed: ${errorText(e)}');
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
