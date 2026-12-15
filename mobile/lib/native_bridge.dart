import 'package:flutter/services.dart';

class NativeBridge {
  static const _channel = MethodChannel('com.clicker.clicker/native');

  static Future<({String baseUrl, String bearerToken})> loadConfig() async {
    try {
      final res = await _channel.invokeMapMethod<String, dynamic>('loadConfig');
      return (
        baseUrl: (res?['baseUrl'] ?? '').toString(),
        bearerToken: (res?['bearerToken'] ?? '').toString(),
      );
    } catch (_) {
      return (baseUrl: '', bearerToken: '');
    }
  }

  static Future<void> saveConfig(String baseUrl, String bearerToken) async {
    try {
      await _channel.invokeMethod('saveConfig', {
        'baseUrl': baseUrl,
        'bearerToken': bearerToken,
      });
    } catch (_) {}
  }

  static Future<({String versionName, int versionCode})> getAppVersion() async {
    try {
      final res = await _channel.invokeMapMethod<String, dynamic>('getAppVersion');
      return (
        versionName: (res?['versionName'] ?? '1.0.0').toString(),
        versionCode: (res?['versionCode'] as num?)?.toInt() ?? 1,
      );
    } catch (_) {
      return (versionName: '1.0.0', versionCode: 1);
    }
  }

  /// The clicker://pair link the app was opened with (e.g. from the camera app), if any.
  static Future<String?> getInitialLink() async {
    try {
      return await _channel.invokeMethod<String>('getInitialLink');
    } catch (_) {
      return null;
    }
  }

  /// Calls [onLink] when a clicker:// link arrives while the app is running.
  static void listenForLinks(void Function(String link) onLink) {
    _channel.setMethodCallHandler((call) async {
      if (call.method == 'onLink' && call.arguments is String) onLink(call.arguments as String);
    });
  }

  static Future<String?> getPref(String key) async {
    try {
      return await _channel.invokeMethod<String>('getPref', {'key': key});
    } catch (_) {
      return null;
    }
  }

  static Future<void> setPref(String key, String value) async {
    try {
      await _channel.invokeMethod('setPref', {'key': key, 'value': value});
    } catch (_) {}
  }

  static Future<void> notify(String title, String body) async {
    try {
      await _channel.invokeMethod('notify', {'title': title, 'body': body});
    } catch (_) {}
  }

  static Future<bool> _call(String method, [Map<String, dynamic>? args]) async {
    try {
      return await _channel.invokeMethod<bool>(method, args) ?? false;
    } catch (_) {
      return false;
    }
  }

  /// Background alerts (briefings, approvals) shown as phone notifications.
  static Future<bool> startAlerts() => _call('startAlerts');
  static Future<bool> stopAlerts() => _call('stopAlerts');
  static Future<bool> cancelAlert(String id) => _call('cancelAlert', {'id': id});
  static Future<bool> notificationsAllowed() => _call('notificationsAllowed');
  static Future<bool> requestNotifications() => _call('requestNotifications');
  static Future<bool> batteryUnrestricted() => _call('batteryUnrestricted');
  static Future<bool> requestBatteryUnrestricted() => _call('requestBatteryUnrestricted');

  /// The app's private storage (kept until the app is uninstalled, unlike the cache).
  static Future<String?> getFilesDir() async {
    try {
      return await _channel.invokeMethod<String>('getFilesDir');
    } catch (_) {
      return null;
    }
  }

  static Future<String> getCacheDir() async {
    final path = await _channel.invokeMethod<String>('getCacheDir');
    return path ?? '/data/local/tmp';
  }

  static Future<({String abi, List<Map<String, dynamic>> entries})?> getInstalledApkInfo() async {
    try {
      final res = await _channel.invokeMapMethod<String, dynamic>('getInstalledApkInfo');
      if (res == null) return null;
      final abi = (res['abi'] ?? 'arm64-v8a').toString();
      final rawEntries = res['entries'] as List<dynamic>? ?? const [];
      final entries = rawEntries.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
      return (abi: abi, entries: entries);
    } catch (_) {
      return null;
    }
  }

  static Future<void> applyApkPatch(String patchPath, String outPath) async {
    await _channel.invokeMethod('applyApkPatch', {'patchPath': patchPath, 'outPath': outPath});
  }

  static Future<void> installApk(String path) async {
    await _channel.invokeMethod('installApk', {'path': path});
  }
}
