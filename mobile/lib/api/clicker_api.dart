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

class ClickerApi {
  ClickerApi({
    this.baseUrl = 'http://127.0.0.1:3847',
    this.bearerToken = '',
  });

  String baseUrl;
  String bearerToken;

  String get _normalizedBase => baseUrl.trim().replaceAll(RegExp(r'/+$'), '');

  Future<Map<String, dynamic>> _request(
    String method,
    String path, {
    Map<String, dynamic>? body,
    bool withAuth = true,
  }) async {
    final uri = Uri.parse('$_normalizedBase$path');
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 8);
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

  Future<({String title, String url, Uint8List imageBytes})> fetchScreenshot() async {
    final res = await _request('GET', '/api/screenshot');
    final result = res['result'] as Map<String, dynamic>;
    final dataUrl = (result['dataUrl'] ?? '').toString();
    final b64 = dataUrl.replaceFirst(RegExp(r'^data:image/png;base64,'), '');
    return (
      title: (result['title'] ?? '').toString(),
      url: (result['url'] ?? '').toString(),
      imageBytes: base64Decode(b64),
    );
  }

  Future<({String versionName, int versionCode, bool apkAvailable, bool patchSupported, int sizeBytes})>
      fetchAppVersion({String? abi}) async {
    final query = (abi != null && abi.isNotEmpty) ? '?abi=${Uri.encodeQueryComponent(abi)}' : '';
    final res = await _request('GET', '/api/app-version$query');
    return (
      versionName: (res['versionName'] ?? '1.0.0').toString(),
      versionCode: (res['versionCode'] as num?)?.toInt() ?? 1,
      apkAvailable: res['apkAvailable'] == true,
      patchSupported: res['patchSupported'] == true,
      sizeBytes: (res['sizeBytes'] as num?)?.toInt() ?? 0,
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
}

