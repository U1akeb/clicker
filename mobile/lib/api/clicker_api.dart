import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

class ApprovalItem {
  ApprovalItem({
    required this.id,
    required this.title,
    this.details = '',
    this.state = 'pending',
  });

  final String id;
  final String title;
  final String details;
  final String state;

  factory ApprovalItem.fromJson(Map<String, dynamic> json) {
    return ApprovalItem(
      id: (json['id'] ?? '').toString(),
      title: (json['title'] ?? 'Approval required').toString(),
      details: (json['details'] ?? '').toString(),
      state: (json['state'] ?? 'pending').toString(),
    );
  }
}

class ConversationSummary {
  ConversationSummary({
    required this.id,
    required this.title,
    required this.updatedAt,
    this.messageCount = 0,
    this.lastMessage = '',
  });

  final String id;
  final String title;
  final String updatedAt;
  final int messageCount;
  final String lastMessage;

  factory ConversationSummary.fromJson(Map<String, dynamic> json) {
    return ConversationSummary(
      id: (json['id'] ?? '').toString(),
      title: (json['title'] ?? 'New Chat').toString(),
      updatedAt: (json['updatedAt'] ?? '').toString(),
      messageCount: (json['messageCount'] as num?)?.toInt() ?? 0,
      lastMessage: (json['lastMessage'] ?? '').toString(),
    );
  }
}

class ChatMessage {
  ChatMessage({
    required this.id,
    required this.role,
    required this.text,
    required this.createdAt,
    this.status = 'sent',
    this.approval,
    this.imageBytes,
  });

  final String id;
  final String role;
  final String text;
  final String createdAt;
  final String status;
  final ApprovalItem? approval;
  final Uint8List? imageBytes;

  factory ChatMessage.fromJson(Map<String, dynamic> json) {
    Uint8List? bytes;
    final b64 = json['imageBase64'];
    if (b64 is String && b64.isNotEmpty) {
      try {
        bytes = base64Decode(b64);
      } catch (_) {
        bytes = null;
      }
    }
    return ChatMessage(
      id: (json['id'] ?? '').toString(),
      role: (json['role'] ?? 'user').toString(),
      text: (json['text'] ?? '').toString(),
      createdAt: (json['createdAt'] ?? '').toString(),
      status: (json['status'] ?? 'sent').toString(),
      approval: json['approval'] is Map<String, dynamic>
          ? ApprovalItem.fromJson(json['approval'] as Map<String, dynamic>)
          : null,
      imageBytes: bytes,
    );
  }
}

String _str(dynamic v, [String fallback = '']) => v == null ? fallback : v.toString();
int _int(dynamic v) => (v as num?)?.toInt() ?? 0;

class StorySource {
  StorySource({required this.name, required this.title, required this.url});
  final String name;
  final String title;
  final String url;

  factory StorySource.fromJson(Map<String, dynamic> j) =>
      StorySource(name: _str(j['name']), title: _str(j['title']), url: _str(j['url']));
}

class Story {
  Story({
    required this.id,
    required this.title,
    required this.summary,
    required this.whyItMatters,
    required this.importance,
    required this.topic,
    required this.sources,
    required this.image,
    required this.saved,
    this.dismissed = false,
  });

  final String id;
  final String title;
  final String summary;
  final String whyItMatters;
  final String importance;
  final String topic;
  final List<StorySource> sources;
  final String image;
  bool saved;
  bool dismissed;

  factory Story.fromJson(Map<String, dynamic> j) => Story(
        id: _str(j['id']),
        title: _str(j['title']),
        summary: _str(j['summary']),
        whyItMatters: _str(j['whyItMatters']),
        importance: _str(j['importance'], 'useful'),
        topic: _str(j['topic'], 'General'),
        sources: (j['sources'] as List<dynamic>? ?? [])
            .whereType<Map<String, dynamic>>()
            .map(StorySource.fromJson)
            .toList(),
        image: _str(j['image']),
        saved: j['saved'] == true,
        dismissed: j['dismissed'] == true,
      );
}

class Briefing {
  Briefing({
    required this.id,
    required this.createdAt,
    required this.headline,
    required this.overview,
    required this.stories,
    required this.sourceCount,
    required this.newItems,
    required this.errors,
  });

  final String id;
  final DateTime createdAt;
  final String headline;
  final String overview;
  final List<Story> stories;
  final int sourceCount;
  final int newItems;
  final List<String> errors;

  factory Briefing.fromJson(Map<String, dynamic> j) {
    final stats = j['stats'] as Map<String, dynamic>? ?? {};
    return Briefing(
      id: _str(j['id']),
      createdAt: DateTime.tryParse(_str(j['createdAt']))?.toLocal() ?? DateTime.now(),
      headline: _str(j['headline']),
      overview: _str(j['overview']),
      stories: (j['stories'] as List<dynamic>? ?? [])
          .whereType<Map<String, dynamic>>()
          .map(Story.fromJson)
          .toList(),
      sourceCount: _int(stats['sources']),
      newItems: _int(stats['newItems']),
      errors: (j['errors'] as List<dynamic>? ?? [])
          .whereType<Map<String, dynamic>>()
          .map((e) => '${e['source']}: ${e['error']}')
          .toList(),
    );
  }
}

class BriefingSummary {
  BriefingSummary({
    required this.id,
    required this.createdAt,
    required this.headline,
    required this.storyCount,
    required this.mustKnow,
    required this.image,
  });

  final String id;
  final DateTime createdAt;
  final String headline;
  final int storyCount;
  final int mustKnow;
  final String image;

  factory BriefingSummary.fromJson(Map<String, dynamic> j) => BriefingSummary(
        id: _str(j['id']),
        createdAt: DateTime.tryParse(_str(j['createdAt']))?.toLocal() ?? DateTime.now(),
        headline: _str(j['headline']),
        storyCount: _int(j['storyCount']),
        mustKnow: _int(j['mustKnow']),
        image: _str(j['image']),
      );
}

class BriefingsInfo {
  BriefingsInfo({
    required this.briefings,
    required this.times,
    required this.enabled,
    required this.nextRunAt,
    required this.running,
    required this.lastError,
  });

  final List<BriefingSummary> briefings;
  final List<String> times;
  final bool enabled;
  final DateTime? nextRunAt;
  final bool running;
  final String lastError;
}

class FeedSource {
  FeedSource({
    required this.id,
    required this.name,
    required this.url,
    required this.focus,
    required this.mode,
    required this.enabled,
  });

  final String id;
  final String name;
  final String url;
  final String focus;
  final String mode;
  bool enabled;

  factory FeedSource.fromJson(Map<String, dynamic> j) => FeedSource(
        id: _str(j['id']),
        name: _str(j['name']),
        url: _str(j['url']),
        focus: _str(j['focus']),
        mode: _str(j['mode'], 'auto'),
        enabled: j['enabled'] != false,
      );
}

class CatalogSource {
  CatalogSource({required this.name, required this.url, required this.following});
  final String name;
  final String url;
  final bool following;
}

class CatalogTopic {
  CatalogTopic({required this.id, required this.label, required this.emoji, required this.description, required this.sources});
  final String id;
  final String label;
  final String emoji;
  final String description;
  final List<CatalogSource> sources;
}

class PcApp {
  PcApp({required this.id, required this.label});
  final String id;
  final String label;
}

class Overview {
  Overview({
    required this.pcName,
    required this.platform,
    required this.uptime,
    required this.cpuPercent,
    required this.memPercent,
    required this.chromeConnected,
    required this.agentLabel,
    required this.userName,
    required this.latestBriefing,
    required this.nextBriefingAt,
    required this.briefingRunning,
  });

  final String pcName;
  final String platform;
  final Duration uptime;
  final int cpuPercent;
  final int memPercent;
  final bool chromeConnected;
  final String agentLabel;
  final String userName;
  final BriefingSummary? latestBriefing;
  final DateTime? nextBriefingAt;
  final bool briefingRunning;

  factory Overview.fromJson(Map<String, dynamic> j) {
    final pc = j['pc'] as Map<String, dynamic>? ?? {};
    final briefings = j['briefings'] as Map<String, dynamic>? ?? {};
    final latest = briefings['latest'];
    return Overview(
      pcName: _str(pc['name'], 'My PC'),
      platform: _str(pc['platform']),
      uptime: Duration(seconds: _int(pc['uptimeSec'])),
      cpuPercent: _int(pc['cpuPercent']),
      memPercent: _int(pc['memPercent']),
      chromeConnected: (j['chrome'] as Map<String, dynamic>?)?['connected'] == true,
      agentLabel: _str((j['agent'] as Map<String, dynamic>?)?['label'], 'No agent'),
      userName: _str((j['user'] as Map<String, dynamic>?)?['name']),
      latestBriefing: latest is Map<String, dynamic> ? BriefingSummary.fromJson(latest) : null,
      nextBriefingAt: DateTime.tryParse(_str(briefings['nextRunAt']))?.toLocal(),
      briefingRunning: briefings['running'] == true,
    );
  }
}

class ClickerApi {
  ClickerApi({
    this.baseUrl = 'http://127.0.0.1:3847',
    this.bearerToken = '',
  });

  String baseUrl;
  String bearerToken;

  /// Private ntfy topic where the PC publishes its current address (it changes when the tunnel restarts).
  String beaconTopic = '';

  /// Called when the app finds the PC at a new address, or learns its beacon topic, so they can be saved.
  void Function(String url)? onAddressChanged;
  void Function(String topic)? onBeaconLearned;

  bool _recovering = false;

  static bool _isNetworkError(Object e) =>
      e is SocketException || e is TimeoutException || e is HandshakeException || e is HttpException ||
      e.toString().contains('host lookup') || e.toString().contains('Connection');

  /// Asks the beacon for the PC's latest address. Returns it when it differs from the current one.
  Future<String?> findNewAddress() async {
    if (beaconTopic.isEmpty) return null;
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 10);
    try {
      final req = await client.getUrl(Uri.parse('https://ntfy.sh/${Uri.encodeComponent(beaconTopic)}/json?poll=1&since=all'));
      final res = await req.close().timeout(const Duration(seconds: 15));
      final body = await utf8.decoder.bind(res).join();
      String? url;
      for (final line in const LineSplitter().convert(body)) {
        if (line.trim().isEmpty) continue;
        final event = jsonDecode(line) as Map<String, dynamic>;
        if (event['event'] != 'message') continue;
        try {
          final msg = jsonDecode((event['message'] ?? '').toString()) as Map<String, dynamic>;
          final u = (msg['url'] ?? '').toString();
          if (u.startsWith('https://')) url = u;
        } catch (_) {}
      }
      if (url == null) return null;
      final clean = url.replaceAll(RegExp(r'/+$'), '');
      return clean == _normalizedBase ? null : clean;
    } catch (_) {
      return null;
    } finally {
      client.close(force: true);
    }
  }

  String get _normalizedBase => baseUrl.trim().replaceAll(RegExp(r'/+$'), '');

  Future<Map<String, dynamic>> _request(
    String method,
    String path, {
    Map<String, dynamic>? body,
    bool withAuth = true,
  }) async {
    try {
      return await _send(method, path, body: body, withAuth: withAuth);
    } catch (e) {
      // The PC's address may have changed (new tunnel after a restart). Look it up and try once more.
      if (!_isNetworkError(e) || _recovering) rethrow;
      _recovering = true;
      try {
        final fresh = await findNewAddress();
        if (fresh == null) rethrow;
        baseUrl = fresh;
        onAddressChanged?.call(fresh);
        return await _send(method, path, body: body, withAuth: withAuth);
      } finally {
        _recovering = false;
      }
    }
  }

  Future<Map<String, dynamic>> _send(
    String method,
    String path, {
    Map<String, dynamic>? body,
    bool withAuth = true,
  }) async {
    final uri = Uri.parse('$_normalizedBase$path');
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 20);
    try {
      final req = await client.openUrl(method, uri);
      req.headers.set('Content-Type', 'application/json; charset=utf-8');
      if (withAuth && bearerToken.trim().isNotEmpty) {
        req.headers.set('Authorization', 'Bearer ${bearerToken.trim()}');
      }
      if (body != null) {
        req.add(utf8.encode(jsonEncode(body)));
      }
      final res = await req.close().timeout(const Duration(seconds: 25));
      final raw = await utf8.decoder.bind(res).join();
      final decoded = raw.isNotEmpty ? jsonDecode(raw) : <String, dynamic>{};
      if (decoded is! Map<String, dynamic>) {
        throw Exception('Unexpected server response');
      }
      if (res.statusCode < 200 || res.statusCode >= 300 || decoded['ok'] == false) {
        throw Exception(decoded['error']?.toString() ?? 'HTTP ${res.statusCode}');
      }
      return decoded;
    } finally {
      client.close(force: true);
    }
  }

  Future<Map<String, dynamic>> health() async {
    return _request('GET', '/health', withAuth: false);
  }

  Future<({String activeConversationId, List<ConversationSummary> conversations})> fetchConversations() async {
    final res = await _request('GET', '/api/conversations');
    final rawList = (res['conversations'] as List<dynamic>? ?? []);
    return (
      activeConversationId: (res['activeConversationId'] ?? '').toString(),
      conversations: rawList
          .whereType<Map<String, dynamic>>()
          .map(ConversationSummary.fromJson)
          .toList(),
    );
  }

  Future<ConversationSummary> createConversation([String title = 'New Chat']) async {
    final res = await _request('POST', '/api/conversations', body: {'title': title});
    return ConversationSummary.fromJson(
      (res['conversation'] as Map<String, dynamic>? ?? {}),
    );
  }

  Future<String> deleteConversation(String id) async {
    final res = await _request('DELETE', '/api/conversations/${Uri.encodeComponent(id)}');
    return (res['activeConversationId'] ?? '').toString();
  }

  Future<({bool connected, String conversationId, List<ChatMessage> messages})> fetchChat([
    String? conversationId,
  ]) async {
    final query = conversationId != null && conversationId.isNotEmpty
        ? '?conversationId=${Uri.encodeQueryComponent(conversationId)}'
        : '';
    final res = await _request('GET', '/api/chat$query');
    final rawList = (res['messages'] as List<dynamic>? ?? []);
    return (
      connected: res['connected'] == true,
      conversationId: (res['conversationId'] ?? '').toString(),
      messages: rawList
          .whereType<Map<String, dynamic>>()
          .map(ChatMessage.fromJson)
          .toList(),
    );
  }

  Future<String> sendMessage(String text, [String? conversationId]) async {
    final res = await _request('POST', '/api/chat', body: {
      'text': text,
      if (conversationId != null && conversationId.isNotEmpty) 'conversationId': conversationId,
    });
    return (res['conversationId'] ?? '').toString();
  }

  Future<void> resolveApproval(String id, bool approved) async {
    await _request('POST', '/api/chat/approve', body: {'id': id, 'approved': approved});
  }

  Future<dynamic> runCommand(String action, [Map<String, dynamic> params = const {}]) async {
    final res = await _request('POST', '/api/command', body: {'action': action, 'params': params});
    return res['result'];
  }

  Future<({String title, String url, Uint8List imageBytes, int viewportWidth, int viewportHeight})> fetchScreenshot({
    bool live = false,
  }) async {
    final res = await _request('GET', live ? '/api/screenshot?format=jpeg&quality=60&quiet=1' : '/api/screenshot?format=jpeg&quality=80');
    final result = res['result'] as Map<String, dynamic>;
    final dataUrl = (result['dataUrl'] ?? '').toString();
    final b64 = dataUrl.replaceFirst(RegExp(r'^data:image/\w+;base64,'), '');
    final viewport = result['viewport'] as Map<String, dynamic>? ?? {};
    return (
      title: (result['title'] ?? '').toString(),
      url: (result['url'] ?? '').toString(),
      imageBytes: base64Decode(b64),
      viewportWidth: _int(viewport['width']),
      viewportHeight: _int(viewport['height']),
    );
  }

  Future<({String versionName, int versionCode, bool apkAvailable, bool patchSupported, int sizeBytes, List<String> notes})>
      fetchAppVersion({String? abi}) async {
    final query = (abi != null && abi.isNotEmpty) ? '?abi=${Uri.encodeQueryComponent(abi)}' : '';
    final res = await _request('GET', '/api/app-version$query');
    return (
      versionName: (res['versionName'] ?? '1.0.0').toString(),
      versionCode: (res['versionCode'] as num?)?.toInt() ?? 1,
      apkAvailable: res['apkAvailable'] == true,
      patchSupported: res['patchSupported'] == true,
      sizeBytes: (res['sizeBytes'] as num?)?.toInt() ?? 0,
      notes: (res['notes'] as List<dynamic>? ?? []).map((e) => e.toString()).toList(),
    );
  }

  Future<({int patchBytes, int targetSize, int copiedBytes})> downloadApkPatch(
    String destPath, {
    required String abi,
    required List<Map<String, dynamic>> entries,
    void Function(int received, int total)? onProgress,
  }) async {
    final uri = Uri.parse('$_normalizedBase/api/app-patch');
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 15);
    try {
      final req = await client.postUrl(uri);
      req.headers.set('Content-Type', 'application/json');
      if (bearerToken.trim().isNotEmpty) {
        req.headers.set('Authorization', 'Bearer ${bearerToken.trim()}');
      }
      final bodyBytes = utf8.encode(jsonEncode({'abi': abi, 'entries': entries}));
      req.contentLength = bodyBytes.length;
      req.add(bodyBytes);
      final res = await req.close().timeout(const Duration(minutes: 3));
      if (res.statusCode < 200 || res.statusCode >= 300) {
        throw Exception('Patch download failed (HTTP ${res.statusCode})');
      }
      final total = res.contentLength;
      var received = 0;
      final outFile = File(destPath);
      final sink = outFile.openWrite();
      try {
        await for (final chunk in res) {
          sink.add(chunk);
          received += chunk.length;
          onProgress?.call(received, total);
        }
        await sink.flush();
      } finally {
        await sink.close();
      }
      final targetSize = int.tryParse(res.headers.value('x-target-size') ?? '') ?? 0;
      final copiedBytes = int.tryParse(res.headers.value('x-copied-bytes') ?? '') ?? 0;
      return (patchBytes: received, targetSize: targetSize, copiedBytes: copiedBytes);
    } finally {
      client.close(force: true);
    }
  }

  Future<void> downloadApk(
    String destPath, {
    String? abi,
    void Function(int received, int total)? onProgress,
  }) async {
    final query = (abi != null && abi.isNotEmpty) ? '?abi=${Uri.encodeQueryComponent(abi)}' : '';
    final uri = Uri.parse('$_normalizedBase/apk$query');
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 15);
    try {
      final req = await client.getUrl(uri);
      if (bearerToken.trim().isNotEmpty) {
        req.headers.set('Authorization', 'Bearer ${bearerToken.trim()}');
      }
      final res = await req.close().timeout(const Duration(minutes: 3));
      if (res.statusCode < 200 || res.statusCode >= 300) {
        throw Exception('Download failed (HTTP ${res.statusCode})');
      }
      final total = res.contentLength;
      var received = 0;
      final outFile = File(destPath);
      final sink = outFile.openWrite();
      try {
        await for (final chunk in res) {
          sink.add(chunk);
          received += chunk.length;
          onProgress?.call(received, total);
        }
        await sink.flush();
      } finally {
        await sink.close();
      }
    } finally {
      client.close(force: true);
    }
  }
  bool get isConfigured => baseUrl.trim().isNotEmpty && bearerToken.trim().isNotEmpty;

  Future<Overview> fetchOverview() async {
    final res = await _request('GET', '/api/overview');
    final beacon = (res['beacon'] ?? '').toString();
    if (beacon.isNotEmpty && beacon != beaconTopic) {
      beaconTopic = beacon;
      onBeaconLearned?.call(beacon);
    }
    return Overview.fromJson(res);
  }

  Future<BriefingsInfo> fetchBriefings({int limit = 30}) async {
    final res = await _request('GET', '/api/briefings?limit=$limit');
    final schedule = res['schedule'] as Map<String, dynamic>? ?? {};
    final lastError = res['lastError'] as Map<String, dynamic>?;
    return BriefingsInfo(
      briefings: (res['briefings'] as List<dynamic>? ?? [])
          .whereType<Map<String, dynamic>>()
          .map(BriefingSummary.fromJson)
          .toList(),
      times: (schedule['times'] as List<dynamic>? ?? []).map((t) => t.toString()).toList(),
      enabled: schedule['enabled'] != false,
      nextRunAt: DateTime.tryParse(_str(schedule['nextRunAt']))?.toLocal(),
      running: res['running'] == true,
      lastError: _str(lastError?['message']),
    );
  }

  Future<Briefing> fetchBriefing(String id) async {
    final res = await _request('GET', '/api/briefings/${Uri.encodeComponent(id)}');
    return Briefing.fromJson(res['briefing'] as Map<String, dynamic>);
  }

  Future<void> runBriefingNow() async {
    await _request('POST', '/api/briefings/run');
  }

  Future<void> sendStoryFeedback(String briefingId, String storyId, String action) async {
    await _request('POST', '/api/briefings/feedback', body: {
      'briefingId': briefingId,
      'storyId': storyId,
      'action': action,
    });
  }

  Future<List<FeedSource>> fetchSources() async {
    final res = await _request('GET', '/api/sources');
    return (res['sources'] as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>()
        .map(FeedSource.fromJson)
        .toList();
  }

  Future<FeedSource> addSource({
    required String url,
    String? name,
    String focus = '',
    bool browser = false,
  }) async {
    final res = await _request('POST', '/api/sources', body: {
      'url': url,
      if (name != null && name.isNotEmpty) 'name': name,
      'focus': focus,
      'mode': browser ? 'browser' : 'auto',
    });
    return FeedSource.fromJson(res['source'] as Map<String, dynamic>);
  }

  Future<void> updateSource(String id, Map<String, dynamic> patch) async {
    await _request('POST', '/api/sources/${Uri.encodeComponent(id)}', body: patch);
  }

  Future<void> removeSource(String id) async {
    await _request('DELETE', '/api/sources/${Uri.encodeComponent(id)}');
  }

  Future<({List<CatalogTopic> topics, List<String> selected})> fetchCatalog() async {
    final res = await _request('GET', '/api/catalog');
    final topics = (res['topics'] as List<dynamic>? ?? []).whereType<Map<String, dynamic>>().map((t) {
      return CatalogTopic(
        id: _str(t['id']),
        label: _str(t['label']),
        emoji: _str(t['emoji']),
        description: _str(t['description']),
        sources: (t['sources'] as List<dynamic>? ?? [])
            .whereType<Map<String, dynamic>>()
            .map((s) => CatalogSource(name: _str(s['name']), url: _str(s['url']), following: s['following'] == true))
            .toList(),
      );
    }).toList();
    final selected = (res['selectedTopics'] as List<dynamic>? ?? []).map((e) => e.toString()).toList();
    return (topics: topics, selected: selected);
  }

  Future<({List<String> added, List<String> removed})> applyCatalog(List<String> topics, List<String> sources) async {
    final res = await _request('POST', '/api/catalog', body: {'topics': topics, 'sources': sources});
    List<String> names(dynamic v) => (v as List<dynamic>? ?? []).map((e) => e.toString()).toList();
    return (added: names(res['added']), removed: names(res['removed']));
  }

  Future<List<PcApp>> fetchApps() async {
    final res = await _request('GET', '/api/apps');
    return (res['apps'] as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>()
        .map((a) => PcApp(id: _str(a['id']), label: _str(a['label'])))
        .toList();
  }

  Future<String> launchApp(String id) async {
    final res = await _request('POST', '/api/launch', body: {'app': id});
    return _str(res['label'], id);
  }

  Future<List<Map<String, dynamic>>> fetchTabs() async {
    final res = await runCommand('list_tabs');
    return (res as List<dynamic>? ?? []).whereType<Map<String, dynamic>>().toList();
  }
}
