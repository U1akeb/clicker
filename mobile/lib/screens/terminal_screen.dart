import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:xterm/xterm.dart';

import '../api/clicker_api.dart';
import '../theme.dart';
import '../widgets/neon.dart';

/// A real terminal on the PC. Only works after the owner ran `pocketpc terminal on` on the PC.
class TerminalScreen extends StatefulWidget {
  const TerminalScreen({super.key, required this.api});

  final ClickerApi api;

  @override
  State<TerminalScreen> createState() => _TerminalScreenState();
}

class _TerminalScreenState extends State<TerminalScreen> {
  final _terminal = Terminal(maxLines: 5000);
  final _controller = TerminalController();
  WebSocket? _ws;
  StreamController<List<int>>? _bytes;
  String _status = 'Connecting…';
  bool _off = false;
  bool _ended = false;
  bool _ctrl = false;
  bool _alt = false;
  double _fontSize = 12.5;

  @override
  void initState() {
    super.initState();
    _terminal.onOutput = _onType;
    _terminal.onResize = (cols, rows, _, _) => _sendJson({
          'resize': {'cols': cols, 'rows': rows},
        });
    _connect();
  }

  @override
  void dispose() {
    _ws?.close();
    _bytes?.close();
    _controller.dispose();
    super.dispose();
  }

  Future<void> _connect() async {
    setState(() {
      _status = 'Connecting…';
      _off = false;
      _ended = false;
    });
    try {
      final ws = await widget.api.openSocket('/ws/terminal?cols=${_terminal.viewWidth}&rows=${_terminal.viewHeight}');
      if (!mounted) {
        ws.close();
        return;
      }
      _ws = ws;
      // The shell's output arrives in pieces that can split a character in half; decode it as a stream.
      final bytes = StreamController<List<int>>();
      _bytes = bytes;
      bytes.stream.transform(const Utf8Decoder(allowMalformed: true)).listen(_terminal.write);
      setState(() => _status = '');
      ws.listen(
        (data) {
          if (data is List<int>) {
            bytes.add(data);
          } else if (data is String) {
            final msg = jsonDecode(data) as Map<String, dynamic>;
            if (msg['event'] == 'error') {
              setState(() {
                _off = true;
                _status = (msg['message'] ?? 'The terminal is not available.').toString();
              });
            } else if (msg['event'] == 'exit') {
              setState(() => _ended = true);
            }
          }
        },
        onDone: () {
          if (mounted && !_off) setState(() => _ended = true);
        },
        onError: (_) {
          if (mounted) setState(() => _ended = true);
        },
        cancelOnError: true,
      );
    } catch (e) {
      if (mounted) {
        setState(() {
          _ended = true;
          _status = errorText(e);
        });
      }
    }
  }

  void _sendJson(Map<String, dynamic> msg) {
    final ws = _ws;
    if (ws != null && ws.readyState == WebSocket.open) ws.add(jsonEncode(msg));
  }

  void _sendRaw(String text) {
    final ws = _ws;
    if (ws != null && ws.readyState == WebSocket.open) ws.add(utf8.encode(text));
  }

  /// Everything typed on the phone keyboard lands here. Applies the sticky Ctrl / Alt keys.
  void _onType(String data) {
    var out = data;
    if (_ctrl && data.length == 1) {
      final c = data.toUpperCase().codeUnitAt(0);
      if (c >= 0x40 && c <= 0x5f) out = String.fromCharCode(c & 0x1f);
    }
    if (_alt) out = '\x1b$out';
    if (_ctrl || _alt) {
      setState(() {
        _ctrl = false;
        _alt = false;
      });
    }
    _sendRaw(out);
  }

  void _press(TerminalKey key) {
    HapticFeedback.selectionClick();
    _terminal.keyInput(key, ctrl: _ctrl, alt: _alt);
    if (_ctrl || _alt) {
      setState(() {
        _ctrl = false;
        _alt = false;
      });
    }
  }

  Future<void> _paste() async {
    final data = await Clipboard.getData(Clipboard.kTextPlain);
    final text = data?.text;
    if (text != null && text.isNotEmpty) _terminal.paste(text);
  }

  void _copy() {
    final selection = _controller.selection;
    if (selection == null) {
      toast(context, 'Hold and drag on the text to select it first.');
      return;
    }
    Clipboard.setData(ClipboardData(text: _terminal.buffer.getText(selection)));
    _controller.clearSelection();
    toast(context, 'Copied');
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Neon.bg,
      appBar: AppBar(
        titleSpacing: 0,
        title: Row(
          children: [
            const Text('Terminal'),
            const SizedBox(width: 10),
            if (_status.isEmpty && !_ended && !_off) const PulseDot(color: Neon.lime, size: 7),
          ],
        ),
        actions: [
          IconButton(tooltip: 'Smaller text', onPressed: () => setState(() => _fontSize = (_fontSize - 1).clamp(8, 22)), icon: const Icon(Icons.text_decrease_rounded)),
          IconButton(tooltip: 'Bigger text', onPressed: () => setState(() => _fontSize = (_fontSize + 1).clamp(8, 22)), icon: const Icon(Icons.text_increase_rounded)),
          IconButton(tooltip: 'Copy selection', onPressed: _copy, icon: const Icon(Icons.copy_rounded)),
          IconButton(tooltip: 'Paste', onPressed: _paste, icon: const Icon(Icons.content_paste_rounded)),
        ],
      ),
      body: SafeArea(
        child: _off
            ? _offState()
            : Column(
                children: [
                  Expanded(
                    child: Stack(
                      children: [
                        TerminalView(
                          _terminal,
                          controller: _controller,
                          autofocus: true,
                          backgroundOpacity: 0,
                          padding: const EdgeInsets.fromLTRB(8, 4, 8, 4),
                          textStyle: TerminalStyle(fontSize: _fontSize, fontFamily: 'monospace'),
                          theme: _theme,
                          deleteDetection: true,
                          keyboardType: TextInputType.visiblePassword,
                        ),
                        if (_ended || _status.isNotEmpty)
                          Positioned(
                            left: 16,
                            right: 16,
                            bottom: 14,
                            child: GlassCard(
                              padding: const EdgeInsets.fromLTRB(16, 10, 8, 10),
                              color: Neon.surfaceHigh,
                              child: Row(
                                children: [
                                  Expanded(child: Text(_status.isNotEmpty ? _status : 'The session ended.', style: const TextStyle(fontSize: 13))),
                                  if (_ended) TextButton(onPressed: _connect, child: const Text('New session')),
                                ],
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
                  _keysBar(),
                ],
              ),
      ),
    );
  }

  Widget _offState() {
    return Center(
      child: SingleChildScrollView(
        child: EmptyState(
          icon: Icons.terminal_rounded,
          title: 'The terminal is switched off',
          message:
              'A terminal can do anything on your PC, so you switch it on yourself. On your PC, open a terminal and run:\n\npocketpc terminal on\n\nTurn it off again any time with "pocketpc terminal off".',
          action: NeonButton(label: 'I turned it on', icon: Icons.refresh_rounded, onPressed: _connect),
        ),
      ),
    );
  }

  Widget _keysBar() {
    Widget key(String label, VoidCallback onTap, {bool on = false, double width = 46}) => Padding(
          padding: const EdgeInsets.only(right: 6),
          child: Material(
            color: on ? Neon.cyan : Neon.surfaceHigh,
            borderRadius: BorderRadius.circular(10),
            child: InkWell(
              borderRadius: BorderRadius.circular(10),
              onTap: onTap,
              child: Container(
                constraints: BoxConstraints(minWidth: width),
                height: 38,
                padding: const EdgeInsets.symmetric(horizontal: 10),
                alignment: Alignment.center,
                child: Text(label, style: TextStyle(fontFamily: 'monospace', fontSize: 13, fontWeight: FontWeight.w700, color: on ? Neon.bg : Neon.text)),
              ),
            ),
          ),
        );
    Widget char(String c) => key(c, () {
          HapticFeedback.selectionClick();
          _onType(c);
        }, width: 38);
    return Container(
      decoration: const BoxDecoration(color: Neon.surface, border: Border(top: BorderSide(color: Neon.border))),
      padding: const EdgeInsets.fromLTRB(8, 7, 2, 7),
      height: 52,
      child: ListView(
        scrollDirection: Axis.horizontal,
        children: [
          key('esc', () => _press(TerminalKey.escape)),
          key('tab', () => _press(TerminalKey.tab)),
          key('ctrl', () => setState(() => _ctrl = !_ctrl), on: _ctrl),
          key('alt', () => setState(() => _alt = !_alt), on: _alt),
          key('↑', () => _press(TerminalKey.arrowUp), width: 38),
          key('↓', () => _press(TerminalKey.arrowDown), width: 38),
          key('←', () => _press(TerminalKey.arrowLeft), width: 38),
          key('→', () => _press(TerminalKey.arrowRight), width: 38),
          key('^C', () {
            HapticFeedback.mediumImpact();
            _sendRaw('\x03');
          }),
          for (final c in ['/', '-', '|', '~', '_', '&', '>', '"', "'", r'$', '*', '.']) char(c),
          key('home', () => _press(TerminalKey.home)),
          key('end', () => _press(TerminalKey.end)),
          key('pgup', () => _press(TerminalKey.pageUp)),
          key('pgdn', () => _press(TerminalKey.pageDown)),
        ],
      ),
    );
  }

  static const _theme = TerminalTheme(
    cursor: Neon.cyan,
    selection: Color(0x5522E1FF),
    foreground: Neon.text,
    background: Neon.bg,
    black: Color(0xFF151824),
    red: Color(0xFFFF4D8D),
    green: Color(0xFF3DFFA2),
    yellow: Color(0xFFFFC23D),
    blue: Color(0xFF5C9DFF),
    magenta: Color(0xFF8B5CFF),
    cyan: Color(0xFF22E1FF),
    white: Color(0xFFEDEFF7),
    brightBlack: Color(0xFF8A90A6),
    brightRed: Color(0xFFFF7AA8),
    brightGreen: Color(0xFF7BFFC0),
    brightYellow: Color(0xFFFFD677),
    brightBlue: Color(0xFF8DBBFF),
    brightMagenta: Color(0xFFB093FF),
    brightCyan: Color(0xFF7CEEFF),
    brightWhite: Color(0xFFFFFFFF),
    searchHitBackground: Color(0xFFFFC23D),
    searchHitBackgroundCurrent: Color(0xFF3DFFA2),
    searchHitForeground: Color(0xFF07080D),
  );
}
