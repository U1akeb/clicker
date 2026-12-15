import net from 'node:net';

// Node gives each address only 250 ms to connect before trying the next one ("happy eyeballs").
// On slower connections (mobile hotspots, some home internet) every attempt times out and all
// outgoing requests fail: briefings, phone alerts, the address beacon. Give each attempt more time.
if (typeof net.setDefaultAutoSelectFamilyAttemptTimeout === 'function') {
  net.setDefaultAutoSelectFamilyAttemptTimeout(3000);
}
