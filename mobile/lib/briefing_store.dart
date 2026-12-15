import 'dart:convert';
import 'dart:io';

/// Keeps briefings on the phone, so they can be read with mobile data or no connection, even when the PC is off.
///
/// One JSON file per briefing, in the same format the PC serves. The background alert listener (Android side)
/// also writes new briefings here as soon as they arrive. Files starting with "_" hold extra state.
class BriefingStore {
  BriefingStore(this.dir);

  final Directory dir;
  static const _keep = 60;

  static final _idPattern = RegExp(r'^[\w-]+$');

  File _file(String name) => File('${dir.path}/$name');

  Future<Map<String, dynamic>?> _read(String name) async {
    try {
      final data = jsonDecode(await _file(name).readAsString());
      return data is Map<String, dynamic> ? data : null;
    } catch (_) {
      return null;
    }
  }

  Future<void> _write(String name, Object value) async {
    await dir.create(recursive: true);
    final tmp = _file('$name.tmp');
    await tmp.writeAsString(jsonEncode(value));
    await tmp.rename(_file(name).path);
  }

  Future<void> saveBriefing(Map<String, dynamic> briefing) async {
    final id = (briefing['id'] ?? '').toString();
    if (!_idPattern.hasMatch(id)) return;
    await _write('$id.json', briefing);
    await _prune();
  }

  Future<Map<String, dynamic>?> loadBriefing(String id) => _idPattern.hasMatch(id) ? _read('$id.json') : Future.value(null);

  Future<List<String>> _ids() async {
    if (!await dir.exists()) return [];
    final ids = <String>[];
    await for (final f in dir.list()) {
      final name = f.uri.pathSegments.last;
      if (name.endsWith('.json') && !name.startsWith('_')) ids.add(name.substring(0, name.length - 5));
    }
    // Briefing ids are timestamps (2026-12-15_080000), so sorting by name sorts by date.
    ids.sort((a, b) => b.compareTo(a));
    return ids;
  }

  Future<void> _prune() async {
    final ids = await _ids();
    for (final id in ids.skip(_keep)) {
      try {
        await _file('$id.json').delete();
      } catch (_) {}
    }
  }

  /// Short summaries of the saved briefings, newest first (same shape as the PC's list).
  Future<List<Map<String, dynamic>>> summaries({int limit = 30}) async {
    final out = <Map<String, dynamic>>[];
    for (final id in (await _ids()).take(limit)) {
      final b = await loadBriefing(id);
      if (b == null) continue;
      final stories = (b['stories'] as List<dynamic>? ?? []).whereType<Map<String, dynamic>>().toList();
      out.add({
        'id': b['id'],
        'createdAt': b['createdAt'],
        'headline': b['headline'],
        'storyCount': stories.length,
        'mustKnow': stories.where((s) => s['importance'] == 'must').length,
        'image': stories.map((s) => s['image']).firstWhere((i) => i is String && i.isNotEmpty, orElse: () => ''),
      });
    }
    return out;
  }

  /// The last schedule and source count seen from the PC, shown while offline.
  Future<void> saveInfo(Map<String, dynamic> info) => _write('_info.json', info);
  Future<Map<String, dynamic>?> loadInfo() => _read('_info.json');

  /// Saves, unsaves and dismisses made while the PC was unreachable; sent once it's back.
  Future<List<Map<String, dynamic>>> pendingFeedback() async {
    final data = await _read('_pending.json');
    return (data?['items'] as List<dynamic>? ?? []).whereType<Map<String, dynamic>>().toList();
  }

  Future<void> setPendingFeedback(List<Map<String, dynamic>> items) => _write('_pending.json', {'items': items});

  /// Remembers save / dismiss in the phone's copy, so it shows correctly offline.
  Future<void> applyFeedback(String briefingId, String storyId, String action) async {
    final b = await loadBriefing(briefingId);
    if (b == null) return;
    for (final s in (b['stories'] as List<dynamic>? ?? []).whereType<Map<String, dynamic>>()) {
      if (s['id'] != storyId) continue;
      if (action == 'save') s['saved'] = true;
      if (action == 'unsave') s['saved'] = false;
      if (action == 'dismiss') s['dismissed'] = true;
    }
    await _write('$briefingId.json', b);
  }
}
