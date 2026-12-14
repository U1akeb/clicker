import 'dart:io';
import 'dart:typed_data';

import 'package:clicker/api/clicker_api.dart';
import 'package:flutter_test/flutter_test.dart';

/// A tiny file server that can cut the connection halfway, like a flaky mobile network.
class FlakyServer {
  FlakyServer(this.server, this.data, this.etag);
  final HttpServer server;
  Uint8List data;
  String etag;
  int cutAfter = -1; // bytes to send before dropping the connection; -1 = never
  final ranges = <String?>[];

  String get url => 'http://127.0.0.1:${server.port}/app.apk';

  static Future<FlakyServer> start(Uint8List data) async {
    final s = FlakyServer(await HttpServer.bind(InternetAddress.loopbackIPv4, 0), data, '"v1"');
    s.server.listen(s._handle);
    return s;
  }

  Future<void> _handle(HttpRequest req) async {
    final range = req.headers.value('range');
    ranges.add(range);
    var start = 0;
    final ifRange = req.headers.value('if-range');
    if (range != null && (ifRange == null || ifRange == etag)) {
      start = int.parse(RegExp(r'bytes=(\d+)-').firstMatch(range)!.group(1)!);
      if (start >= data.length) {
        req.response.statusCode = 416;
        await req.response.close();
        return;
      }
      req.response.statusCode = 206;
      req.response.headers.set('content-range', 'bytes $start-${data.length - 1}/${data.length}');
    }
    req.response.headers.set('etag', etag);
    req.response.contentLength = data.length - start;
    final body = data.sublist(start);
    if (cutAfter >= 0 && cutAfter < body.length) {
      final socket = await req.response.detachSocket();
      socket.add(body.sublist(0, cutAfter));
      await socket.flush();
      socket.destroy();
      return;
    }
    req.response.add(body);
    await req.response.close();
  }
}

void main() {
  HttpOverrides.global = null;
  late Directory dir;
  late FlakyServer server;
  final original = Uint8List.fromList(List.generate(400000, (i) => (i * 31 + 7) % 256));

  setUp(() async {
    dir = await Directory.systemTemp.createTemp('pocketpc-dl');
    server = await FlakyServer.start(original);
  });
  tearDown(() async {
    await server.server.close(force: true);
    await dir.delete(recursive: true);
  });

  test('an interrupted download continues from where it stopped', () async {
    final api = ClickerApi(baseUrl: '');
    final dest = '${dir.path}/app.apk';

    server.cutAfter = 150000;
    await expectLater(api.downloadResumable(server.url, dest, withAuth: false), throwsA(anything));
    final kept = await ClickerApi.partialSize(dest);
    expect(kept, greaterThan(0), reason: 'the part that arrived is kept');
    expect(File(dest).existsSync(), isFalse);

    server.cutAfter = -1;
    final progress = <int>[];
    await api.downloadResumable(server.url, dest, withAuth: false, onProgress: (r, t) => progress.add(r));
    expect(server.ranges.last, 'bytes=$kept-', reason: 'only the missing bytes are requested');
    expect(progress.first, kept, reason: 'progress starts where it left off, not at zero');
    expect(await File(dest).readAsBytes(), original);
    expect(await ClickerApi.partialSize(dest), 0);
  });

  test('if the app was rebuilt meanwhile, the download starts over instead of mixing files', () async {
    final api = ClickerApi(baseUrl: '');
    final dest = '${dir.path}/app.apk';
    server.cutAfter = 100000;
    await expectLater(api.downloadResumable(server.url, dest, withAuth: false), throwsA(anything));

    final rebuilt = Uint8List.fromList(List.generate(300000, (i) => (i * 17 + 3) % 256));
    server
      ..data = rebuilt
      ..etag = '"v2"'
      ..cutAfter = -1;
    await api.downloadResumable(server.url, dest, withAuth: false);
    expect(await File(dest).readAsBytes(), rebuilt);
  });

  test('survives several drops in a row', () async {
    final api = ClickerApi(baseUrl: '');
    final dest = '${dir.path}/app.apk';
    server.cutAfter = 90000;
    for (var i = 0; i < 3; i++) {
      await expectLater(api.downloadResumable(server.url, dest, withAuth: false), throwsA(anything));
    }
    expect(await ClickerApi.partialSize(dest), greaterThanOrEqualTo(180000));
    server.cutAfter = -1;
    await api.downloadResumable(server.url, dest, withAuth: false);
    expect(await File(dest).readAsBytes(), original);
  });
}
