import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../api/clicker_api.dart';
import '../theme.dart';
import '../widgets/neon.dart';

/// Live view of the whole PC screen with touch control.
///
/// One finger: tap = click, slide = scroll (the page follows your finger), hold = right-click,
/// hold then move = drag (select text, move windows). Two fingers: pinch to zoom, slide to move around.
/// When a text box is selected on the PC, the phone keyboard opens and types straight into it.
class RemoteScreen extends StatefulWidget {
  const RemoteScreen({super.key, required this.api});

  final ClickerApi api;

  @override
  State<RemoteScreen> createState() => _RemoteScreenState();
}

// Zero-width characters kept in the hidden text box, so the keyboard always has something to delete.
const _sentinel = '\u200B\u200B\u200B\u200B';

class _RemoteScreenState extends State<RemoteScreen> {
  WebSocket? _ws;
  String _status = 'Connecting to your PC…';
  bool _error = false;
  bool _closing = false;
  int _attempt = 0;

  // Frames: decode one at a time and always jump to the newest, then tell the PC to send the next.
  ui.Image? _image;
  Uint8List? _pendingFrame;
  bool _decoding = false;
  double _aspect = 16 / 9;
  double _screenWidth = 1920;
  int _frames = 0;
  int _fps = 0;
  Timer? _fpsTimer;

  String _quality = 'medium';
  final _zoom = TransformationController();

  // Gestures
  bool _twoFingers = false;
  bool _scrolling = false;
  double _startScale = 1;
  Offset _swipe = Offset.zero;
  DateTime _lastSwipe = DateTime.fromMillisecondsSinceEpoch(0);
  Offset? _holdAt;
  bool _holdDragging = false;
  DateTime _lastMove = DateTime.fromMillisecondsSinceEpoch(0);
  Offset _tapMark = Offset.zero;
  int _tapMarkId = 0;
  Color _tapColor = Neon.cyan;

  // Typing
  bool _typing = false;
  bool _typingAuto = false;
  String _typingInto = '';
  bool _password = false;
  Timer? _blurTimer;
  final Set<String> _mods = {};
  final _input = TextEditingController(text: _sentinel);
  final _inputFocus = FocusNode();

  @override
  void initState() {
    super.initState();
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.immersiveSticky);
    SystemChrome.setPreferredOrientations(DeviceOrientation.values);
    _resetInput();
    _connect();
    _fpsTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() => _fps = _frames);
      _frames = 0;
    });
  }

  @override
  void dispose() {
    _closing = true;
    _fpsTimer?.cancel();
    _blurTimer?.cancel();
    _ws?.close();
    _image?.dispose();
    _input.dispose();
    _inputFocus.dispose();
    _zoom.dispose();
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
    SystemChrome.setPreferredOrientations([DeviceOrientation.portraitUp]);
    super.dispose();
  }

  // ---------------------------------------------------------------- connection

  Future<void> _connect() async {
    setState(() {
      _error = false;
      _status = _attempt == 0 ? 'Connecting to your PC…' : 'Reconnecting…';
    });
    try {
      final ws = await widget.api.openSocket('/ws/desktop?quality=$_quality');
      if (_closing) {
        ws.close();
        return;
      }
      _ws = ws;
      _attempt = 0;
      ws.listen(
        (data) {
          if (data is List<int>) {
            _onFrame(data is Uint8List ? data : Uint8List.fromList(data));
          } else if (data is String) {
            _onStatus(jsonDecode(data) as Map<String, dynamic>);
          }
        },
        onDone: _onDropped,
        onError: (_) => _onDropped(),
        cancelOnError: true,
      );
    } catch (e) {
      _onDropped(errorText(e));
    }
  }

  void _onDropped([String? reason]) {
    if (_closing || !mounted) return;
    _ws = null;
    _pendingFrame = null;
    if (_attempt < 5) {
      _attempt++;
      setState(() => _status = 'Connection lost. Reconnecting…');
      Future<void>.delayed(Duration(seconds: _attempt), () => mounted && !_closing ? _connect() : null);
    } else {
      setState(() {
        _error = true;
        _status = reason ?? 'Lost the connection to your PC.';
      });
    }
  }

  void _send(Map<String, dynamic> msg) {
    final ws = _ws;
    if (ws != null && ws.readyState == WebSocket.open) ws.add(jsonEncode(msg));
  }

  void _onFrame(Uint8List bytes) {
    // A newer frame replaces one still waiting; the PC is told it was handled so it keeps sending.
    if (_pendingFrame != null) _send({'t': 'ack'});
    _pendingFrame = bytes;
    _pump();
  }

  Future<void> _pump() async {
    if (_decoding || _pendingFrame == null) return;
    _decoding = true;
    final bytes = _pendingFrame!;
    _pendingFrame = null;
    try {
      final codec = await ui.instantiateImageCodec(bytes);
      final frame = await codec.getNextFrame();
      codec.dispose();
      if (!mounted) {
        frame.image.dispose();
        return;
      }
      final old = _image;
      setState(() {
        _image = frame.image;
        if (_status.isNotEmpty && !_error) _status = '';
      });
      old?.dispose();
      _frames++;
    } catch (_) {
      // A broken frame: skip it.
    } finally {
      _decoding = false;
      _send({'t': 'ack'});
    }
    _pump();
  }

  void _onStatus(Map<String, dynamic> msg) {
    switch (msg['event']) {
      case 'ready':
        final w = (msg['width'] as num).toDouble(), h = (msg['height'] as num).toDouble();
        if (w > 0 && h > 0) {
          setState(() {
            _aspect = w / h;
            _screenWidth = w;
          });
        }
      case 'error':
        setState(() {
          _error = true;
          _status = (msg['message'] ?? 'Screen sharing failed.').toString();
        });
      case 'textFocus':
        _onTextFocus(msg);
    }
  }

  // ---------------------------------------------------------------- typing

  void _onTextFocus(Map<String, dynamic> msg) {
    _blurTimer?.cancel();
    if (msg['editable'] == true) {
      final app = (msg['app'] ?? '').toString();
      setState(() {
        _typingAuto = true;
        _typing = true;
        _password = msg['password'] == true;
        _typingInto = app;
      });
      _inputFocus.requestFocus();
      SystemChannels.textInput.invokeMethod<void>('TextInput.show');
    } else if (_typingAuto) {
      // Focus often hops between elements; wait a moment before closing the keyboard.
      _blurTimer = Timer(const Duration(milliseconds: 600), () {
        if (!mounted || !_typingAuto) return;
        setState(() {
          _typing = false;
          _typingAuto = false;
        });
        _inputFocus.unfocus();
      });
    }
  }

  void _toggleKeyboard() {
    HapticFeedback.selectionClick();
    _blurTimer?.cancel();
    setState(() {
      _typing = !_typing;
      _typingAuto = false;
      _typingInto = '';
      _password = false;
    });
    if (_typing) {
      _inputFocus.requestFocus();
    } else {
      _inputFocus.unfocus();
    }
  }

  void _resetInput() {
    _input.value = const TextEditingValue(text: _sentinel, selection: TextSelection.collapsed(offset: _sentinel.length));
  }

  /// Turns whatever the phone keyboard did to the hidden text box into keystrokes on the PC.
  void _onInputChanged(String value) {
    var common = 0;
    while (common < value.length && common < _sentinel.length && value[common] == _sentinel[common]) {
      common++;
    }
    final deleted = _sentinel.length - common;
    final inserted = value.substring(common).replaceAll('\u200B', '');
    for (var i = 0; i < deleted; i++) {
      _send({'t': 'key', 'key': 'Backspace'});
    }
    if (inserted.isNotEmpty) {
      if (_mods.isNotEmpty && inserted.length == 1) {
        _send({'t': 'key', 'key': inserted, 'mods': _mods.toList()});
        setState(_mods.clear);
      } else {
        _send({'t': 'text', 's': inserted});
      }
    }
    _resetInput();
  }

  void _key(String key, [List<String>? mods]) {
    HapticFeedback.selectionClick();
    _send({'t': 'key', 'key': key, 'mods': mods ?? _mods.toList()});
    if (mods == null && _mods.isNotEmpty) setState(_mods.clear);
  }

  // ---------------------------------------------------------------- pointer

  /// The picture's rectangle inside the view (letterboxed), before zoom.
  Rect _pictureRect(Size box) {
    final boxAspect = box.width / box.height;
    late double w, h;
    if (boxAspect > _aspect) {
      h = box.height;
      w = h * _aspect;
    } else {
      w = box.width;
      h = w / _aspect;
    }
    return Rect.fromLTWH((box.width - w) / 2, (box.height - h) / 2, w, h);
  }

  /// Converts a point on the phone into 0..1 coordinates of the PC screen (handles letterboxing and zoom).
  Offset? _toScreen(Offset local, Size box) {
    final p = _zoom.toScene(local);
    final r = _pictureRect(box);
    final x = (p.dx - r.left) / r.width, y = (p.dy - r.top) / r.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return null;
    return Offset(x, y);
  }

  /// How many PC pixels one phone pixel covers right now.
  double _pcPixelsPerPhonePixel(Size box) => _screenWidth / _pictureRect(box).width / _zoom.value.getMaxScaleOnAxis();

  void _moveTo(Offset local, Size box, {bool force = false}) {
    final now = DateTime.now();
    if (!force && now.difference(_lastMove).inMilliseconds < 30) return;
    final p = _toScreen(local, box);
    if (p == null) return;
    _lastMove = now;
    _send({'t': 'move', 'x': p.dx, 'y': p.dy});
  }

  void _mark(Offset local, Color color) => setState(() {
        _tapMark = local;
        _tapColor = color;
        _tapMarkId++;
      });

  void _click(Offset local, Size box, String button) {
    if (_toScreen(local, box) == null) return;
    HapticFeedback.lightImpact();
    _moveTo(local, box, force: true);
    _send({'t': 'down', 'b': button});
    _send({'t': 'up', 'b': button});
    _mark(local, button == 'right' ? Neon.violet : Neon.cyan);
  }

  void _flushSwipe({bool end = false}) {
    if (_swipe != Offset.zero) {
      _send({'t': 'swipe', 'dx': _swipe.dx, 'dy': _swipe.dy});
      _swipe = Offset.zero;
      _lastSwipe = DateTime.now();
    }
    if (end) _send({'t': 'swipe', 'end': true});
  }

  void _onScaleStart(ScaleStartDetails d, Size box) {
    _twoFingers = d.pointerCount > 1;
    _startScale = _zoom.value.getMaxScaleOnAxis();
    _scrolling = false;
    _swipe = Offset.zero;
    if (!_twoFingers) {
      // Put the pointer under the finger first, so the right part of the window scrolls.
      _moveTo(d.localFocalPoint, box, force: true);
      _scrolling = true;
    }
  }

  void _onScaleUpdate(ScaleUpdateDetails d, Size box) {
    if (d.pointerCount > 1 && !_twoFingers) {
      _twoFingers = true;
      if (_scrolling) {
        _flushSwipe(end: true);
        _scrolling = false;
      }
      _startScale = _zoom.value.getMaxScaleOnAxis() / d.scale;
    }
    if (_twoFingers) {
      // Pinch to zoom the picture and slide it around (nothing is sent to the PC).
      final scale = (_startScale * d.scale).clamp(1.0, 5.0);
      final current = _zoom.value.getMaxScaleOnAxis();
      final focal = _zoom.toScene(d.localFocalPoint);
      final delta = d.focalPointDelta;
      final m = _zoom.value.clone()
        ..translateByDouble(focal.dx, focal.dy, 0, 1)
        ..scaleByDouble(scale / current, scale / current, 1, 1)
        ..translateByDouble(-focal.dx, -focal.dy, 0, 1);
      final s = m.getMaxScaleOnAxis();
      m.translateByDouble(delta.dx / s, delta.dy / s, 0, 1);
      setState(() => _zoom.value = _clamp(m, box));
      return;
    }
    if (_scrolling) {
      // The content follows the finger, like scrolling on the phone itself.
      _swipe -= d.focalPointDelta * _pcPixelsPerPhonePixel(box);
      if (DateTime.now().difference(_lastSwipe).inMilliseconds >= 16) _flushSwipe();
    }
  }

  void _onScaleEnd(ScaleEndDetails d) {
    if (_scrolling) _flushSwipe(end: true);
    _scrolling = false;
    _twoFingers = false;
  }

  void _onHoldStart(LongPressStartDetails d, Size box) {
    if (_toScreen(d.localPosition, box) == null) return;
    HapticFeedback.mediumImpact();
    _holdAt = d.localPosition;
    _holdDragging = false;
    _mark(d.localPosition, Neon.violet);
  }

  void _onHoldMove(LongPressMoveUpdateDetails d, Size box) {
    final start = _holdAt;
    if (start == null) return;
    if (!_holdDragging && d.offsetFromOrigin.distance > 10) {
      // Hold, then move: press the button down and drag (select text, move a window…).
      _holdDragging = true;
      HapticFeedback.selectionClick();
      _moveTo(start, box, force: true);
      _send({'t': 'down', 'b': 'left'});
    }
    if (_holdDragging) _moveTo(d.localPosition, box);
  }

  void _onHoldEnd(LongPressEndDetails d, Size box) {
    final start = _holdAt;
    _holdAt = null;
    if (start == null) return;
    if (_holdDragging) {
      _moveTo(d.localPosition, box, force: true);
      _send({'t': 'up', 'b': 'left'});
      _holdDragging = false;
    } else {
      _click(start, box, 'right');
    }
  }

  /// Keeps the zoomed picture from sliding off the screen.
  Matrix4 _clamp(Matrix4 m, Size box) {
    final s = m.getMaxScaleOnAxis();
    if (s <= 1.001) return Matrix4.identity();
    final t = m.getTranslation();
    m.setTranslationRaw(t.x.clamp(box.width * (1 - s), 0.0), t.y.clamp(box.height * (1 - s), 0.0), 0);
    return m;
  }

  void _setQuality(String q) {
    setState(() => _quality = q);
    _send({'t': 'quality', 'level': q});
  }

  // ---------------------------------------------------------------- UI

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.black,
      resizeToAvoidBottomInset: true,
      body: Stack(
        children: [
          SafeArea(
            child: Column(
              children: [
                _toolbar(),
                Expanded(child: LayoutBuilder(builder: (context, c) => _view(Size(c.maxWidth, c.maxHeight)))),
                _typingBar(),
              ],
            ),
          ),
          // Invisible text box the phone keyboard types into; always at the same place so it keeps focus.
          Positioned(left: 0, top: 0, width: 2, height: 2, child: Opacity(opacity: 0, child: _hiddenField())),
        ],
      ),
    );
  }

  Widget _toolbar() {
    final zoomed = _zoom.value.getMaxScaleOnAxis() > 1.01;
    return Container(
      height: 48,
      padding: const EdgeInsets.symmetric(horizontal: 4),
      color: Neon.bg,
      child: Row(
        children: [
          IconButton(onPressed: () => Navigator.of(context).pop(), icon: const Icon(Icons.arrow_back_rounded), tooltip: 'Back'),
          if (_image != null) ...[
            const PulseDot(color: Neon.pink, size: 7),
            const SizedBox(width: 2),
            Text('LIVE · $_fps fps', style: const TextStyle(fontFamily: Neon.display, fontSize: 12, fontWeight: FontWeight.w600)),
          ],
          const Spacer(),
          if (zoomed)
            IconButton(
              tooltip: 'Fit to screen',
              onPressed: () => setState(() => _zoom.value = Matrix4.identity()),
              icon: const Icon(Icons.zoom_out_map_rounded),
            ),
          PopupMenuButton<String>(
            tooltip: 'Picture quality',
            icon: const Icon(Icons.hd_rounded),
            color: Neon.surfaceHigh,
            initialValue: _quality,
            onSelected: _setQuality,
            itemBuilder: (_) => const [
              PopupMenuItem(value: 'low', child: Text('Low · saves data')),
              PopupMenuItem(value: 'medium', child: Text('Medium')),
              PopupMenuItem(value: 'high', child: Text('High · sharp')),
            ],
          ),
          IconButton(tooltip: 'How to use', onPressed: _showHelp, icon: const Icon(Icons.touch_app_rounded)),
          Padding(
            padding: const EdgeInsets.only(left: 2, right: 6),
            child: InkWell(
              borderRadius: BorderRadius.circular(12),
              onTap: _toggleKeyboard,
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 7),
                decoration: BoxDecoration(
                  gradient: _typing ? Neon.accentGradient : null,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: _typing ? Colors.transparent : Neon.border),
                ),
                child: Icon(Icons.keyboard_rounded, size: 19, color: _typing ? Neon.bg : Neon.text),
              ),
            ),
          ),
        ],
      ),
    );
  }

  void _showHelp() {
    Widget row(IconData icon, String title, String text) => Padding(
          padding: const EdgeInsets.only(bottom: 14),
          child: Row(
            children: [
              Container(
                width: 40,
                height: 40,
                decoration: BoxDecoration(color: Neon.surfaceHigh, borderRadius: BorderRadius.circular(12), border: Border.all(color: Neon.border)),
                child: Icon(icon, color: Neon.cyan, size: 21),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(title, style: const TextStyle(fontWeight: FontWeight.w700)),
                    Text(text, style: const TextStyle(color: Neon.textMuted, fontSize: 13)),
                  ],
                ),
              ),
            ],
          ),
        );
    showModalBottomSheet<void>(
      context: context,
      backgroundColor: Neon.surface,
      showDragHandle: true,
      builder: (_) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(22, 0, 22, 10),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              row(Icons.touch_app_rounded, 'Tap', 'Click'),
              row(Icons.swipe_vertical_rounded, 'Slide one finger', 'Scroll. The page follows your finger.'),
              row(Icons.back_hand_rounded, 'Hold', 'Right-click'),
              row(Icons.pan_tool_alt_rounded, 'Hold, then move', 'Drag: select text, move windows'),
              row(Icons.pinch_rounded, 'Two fingers', 'Pinch to zoom, slide to look around'),
              row(Icons.keyboard_rounded, 'Tap a text box', 'Your keyboard opens and types on the PC'),
            ],
          ),
        ),
      ),
    );
  }

  Widget _view(Size box) {
    if (_image == null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(28),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (_error) const Icon(Icons.desktop_access_disabled_rounded, color: Neon.pink, size: 40) else const CircularProgressIndicator(),
              const SizedBox(height: 16),
              Text(_status, textAlign: TextAlign.center, style: TextStyle(color: _error ? Neon.pink : Neon.textMuted)),
              if (_error) ...[
                const SizedBox(height: 16),
                OutlinedButton(
                  onPressed: () {
                    _attempt = 0;
                    _connect();
                  },
                  child: const Text('Try again'),
                ),
              ],
            ],
          ),
        ),
      );
    }
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTapUp: (d) => _click(d.localPosition, box, 'left'),
      onLongPressStart: (d) => _onHoldStart(d, box),
      onLongPressMoveUpdate: (d) => _onHoldMove(d, box),
      onLongPressEnd: (d) => _onHoldEnd(d, box),
      onScaleStart: (d) => _onScaleStart(d, box),
      onScaleUpdate: (d) => _onScaleUpdate(d, box),
      onScaleEnd: _onScaleEnd,
      child: Stack(
        fit: StackFit.expand,
        children: [
          ClipRect(
            child: Transform(
              transform: _zoom.value,
              child: Center(
                child: AspectRatio(
                  aspectRatio: _aspect,
                  child: RawImage(image: _image, fit: BoxFit.fill, filterQuality: FilterQuality.medium),
                ),
              ),
            ),
          ),
          if (_tapMarkId > 0)
            Positioned(
              left: _tapMark.dx - 22,
              top: _tapMark.dy - 22,
              child: IgnorePointer(
                child: TweenAnimationBuilder<double>(
                  key: ValueKey(_tapMarkId),
                  tween: Tween(begin: 0.3, end: 1),
                  duration: const Duration(milliseconds: 420),
                  builder: (context, t, _) => Opacity(
                    opacity: ((1 - t) * 1.4).clamp(0.0, 1.0),
                    child: Transform.scale(
                      scale: t,
                      child: Container(
                        width: 44,
                        height: 44,
                        decoration: BoxDecoration(
                          shape: BoxShape.circle,
                          border: Border.all(color: _tapColor, width: 3),
                          boxShadow: Neon.glow(_tapColor, strength: 0.8, blur: 16),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          if (_status.isNotEmpty)
            Positioned(
              top: 10,
              left: 0,
              right: 0,
              child: Center(
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                  decoration: BoxDecoration(color: Neon.surfaceHigh, borderRadius: BorderRadius.circular(99), border: Border.all(color: Neon.border)),
                  child: Text(_status, style: const TextStyle(fontSize: 12.5)),
                ),
              ),
            ),
        ],
      ),
    );
  }

  Widget _typingBar() {
    const keys = [
      ('Enter', 'Enter'), ('⌫', 'Backspace'), ('Tab', 'Tab'), ('Esc', 'Escape'), ('←', 'ArrowLeft'), ('→', 'ArrowRight'),
      ('↑', 'ArrowUp'), ('↓', 'ArrowDown'), ('Del', 'Delete'), ('Home', 'Home'), ('End', 'End'),
    ];
    const mods = ['Control', 'Alt', 'Shift', 'Super'];
    const combos = [
      ('Copy', 'c', ['Control']), ('Paste', 'v', ['Control']), ('Undo', 'z', ['Control']), ('Select all', 'a', ['Control']),
      ('Switch app', 'Tab', ['Alt']), ('Close window', 'F4', ['Alt']),
    ];
    Widget chip(String label, VoidCallback onTap, {bool on = false}) => Padding(
          padding: const EdgeInsets.only(right: 6),
          child: Material(
            color: on ? Neon.cyan : Neon.surfaceHigh,
            borderRadius: BorderRadius.circular(10),
            child: InkWell(
              borderRadius: BorderRadius.circular(10),
              onTap: onTap,
              child: Container(
                height: 34,
                constraints: const BoxConstraints(minWidth: 40),
                padding: const EdgeInsets.symmetric(horizontal: 11),
                alignment: Alignment.center,
                child: Text(label, style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: on ? Neon.bg : Neon.text)),
              ),
            ),
          ),
        );
    return AnimatedSize(
      duration: const Duration(milliseconds: 220),
      curve: Curves.easeOutCubic,
      child: !_typing
          ? const SizedBox(width: double.infinity)
          : Container(
              decoration: const BoxDecoration(color: Neon.bg, border: Border(top: BorderSide(color: Neon.border))),
              padding: const EdgeInsets.fromLTRB(10, 8, 4, 8),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Row(
                    children: [
                      Container(
                        width: 8,
                        height: 8,
                        decoration: BoxDecoration(shape: BoxShape.circle, color: Neon.lime, boxShadow: Neon.glow(Neon.lime, strength: 0.8, blur: 8)),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          _password
                              ? 'Typing a password. It is not shown here.'
                              : (_typingInto.isEmpty ? 'Your keyboard types on your PC' : 'Typing into $_typingInto'),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(fontSize: 12.5, color: Neon.textMuted),
                        ),
                      ),
                      TextButton(
                        onPressed: () => _inputFocus.hasFocus
                            ? SystemChannels.textInput.invokeMethod<void>('TextInput.show')
                            : _inputFocus.requestFocus(),
                        child: const Text('Keyboard'),
                      ),
                      IconButton(tooltip: 'Close', onPressed: _toggleKeyboard, icon: const Icon(Icons.keyboard_hide_rounded, size: 20)),
                    ],
                  ),
                  const SizedBox(height: 4),
                  SizedBox(
                    height: 34,
                    child: ListView(
                      scrollDirection: Axis.horizontal,
                      children: [
                        for (final m in mods)
                          chip(m == 'Control' ? 'Ctrl' : m, () => setState(() => _mods.contains(m) ? _mods.remove(m) : _mods.add(m)), on: _mods.contains(m)),
                        for (final (label, key) in keys) chip(label, () => _key(key)),
                      ],
                    ),
                  ),
                  const SizedBox(height: 6),
                  SizedBox(
                    height: 34,
                    child: ListView(
                      scrollDirection: Axis.horizontal,
                      children: [for (final (label, key, m) in combos) chip(label, () => _key(key, m))],
                    ),
                  ),
                ],
              ),
            ),
    );
  }

  Widget _hiddenField() {
    return TextField(
      controller: _input,
      focusNode: _inputFocus,
      onChanged: _onInputChanged,
      // Enter goes to the PC; keep the keyboard open for the next line.
      onSubmitted: (_) {
        _send({'t': 'key', 'key': 'Enter'});
        _resetInput();
        _inputFocus.requestFocus();
      },
      onEditingComplete: () {},
      textInputAction: TextInputAction.send,
      keyboardType: TextInputType.visiblePassword,
      autocorrect: false,
      enableSuggestions: false,
      enableInteractiveSelection: false,
      showCursor: false,
      style: const TextStyle(color: Colors.transparent, fontSize: 1),
      decoration: const InputDecoration.collapsed(hintText: ''),
    );
  }
}
