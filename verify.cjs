const assert = require('assert');
const QRCodec = require('../qr-codec.js');
const OpenSeatStore = require('../store.js');

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

function run() {
  const store = OpenSeatStore.createStore(makeMemoryStorage());

  // 1. Seeded data integrity: check 50-min capacity and exact booking counts
  const initialWorkshops = store.listWorkshops();
  assert.strictEqual(initialWorkshops.length, 4, 'Should seed 4 workshops');
  for (const w of initialWorkshops) {
    assert.ok(w.capacity >= 50, `Workshop ${w.title} capacity must be >= 50`);
  }

  const fullWorkshop = initialWorkshops.find(w => w.id === 'ws-python-civic');
  assert.strictEqual(fullWorkshop.stats.bookedCount, 50);
  assert.strictEqual(fullWorkshop.stats.remaining, 0);
  assert.strictEqual(fullWorkshop.stats.isFull, true);

  // 2. Unauthorized organizer cannot create workshop, scan QR, or mark present
  const unauthCreate = store.createWorkshop({
    title: 'Blocked Workshop',
    tutorName: 'Test',
    date: '2026-12-22',
    startTime: '10:00',
    location: 'Room 1',
    capacity: 50
  });
  assert.strictEqual(unauthCreate.ok, false);
  assert.strictEqual(unauthCreate.code, 'UNAUTHORIZED');

  const unauthLookup = store.lookupReservationByQr('OS-URBA-1000');
  assert.strictEqual(unauthLookup.ok, false);
  assert.strictEqual(unauthLookup.code, 'UNAUTHORIZED');

  const unauthMark = store.markAttendeePresent('OS-URBA-1000');
  assert.strictEqual(unauthMark.ok, false);
  assert.strictEqual(unauthMark.code, 'UNAUTHORIZED');

  // 3. Full-capacity workshop rejects bookings
  const fullBooking = store.bookSeat({
    workshopId: 'ws-python-civic',
    attendeeName: 'Alex Mercer',
    attendeeEmail: 'alex@example.com'
  });
  assert.strictEqual(fullBooking.ok, false);
  assert.strictEqual(fullBooking.code, 'CAPACITY_FULL');

  // 4. Authorize organizer with wrong passcode fails; valid passcode succeeds
  const badAuth = store.authorizeOrganizer({ name: 'Jordan', passcode: 'WRONG' });
  assert.strictEqual(badAuth.ok, false);

  const goodAuth = store.authorizeOrganizer({ name: 'Jordan Alvarez', passcode: 'TUTOR-2026' });
  assert.strictEqual(goodAuth.ok, true);

  // 5. Minimum 50-seat capacity validation when creating workshop
  const lowCap = store.createWorkshop({
    title: 'Too Small Room',
    tutorName: 'Jordan Alvarez',
    date: '2026-12-25',
    startTime: '15:00',
    location: 'Tiny Closet',
    capacity: 49
  });
  assert.strictEqual(lowCap.ok, false);
  assert.ok(lowCap.fieldErrors.capacity.includes('50'));

  // 6. Creating a 50-seat workshop starts with 0 bookings (50 is min capacity, NOT guaranteed bookings)
  const created = store.createWorkshop({
    title: 'Community Pottery',
    tutorName: 'Jordan Alvarez',
    date: '2026-12-25',
    startTime: '15:00',
    location: 'Clay Studio 3',
    capacity: 50
  });
  assert.strictEqual(created.ok, true);
  assert.strictEqual(created.workshop.capacity, 50);
  assert.strictEqual(created.workshop.stats.bookedCount, 0);
  assert.strictEqual(created.workshop.stats.remaining, 50);
  assert.strictEqual(created.workshop.stats.isFull, false);

  // 7. Attendee books the new workshop & receives unique QR token
  const booking1 = store.bookSeat({
    workshopId: created.workshop.id,
    attendeeName: 'Samira Kapoor',
    attendeeEmail: 'samira@example.com'
  });
  assert.strictEqual(booking1.ok, true);
  assert.ok(booking1.reservation.qrToken.startsWith('OPENSEAT|1|'));
  assert.strictEqual(booking1.workshop.stats.bookedCount, 1);
  assert.strictEqual(booking1.workshop.stats.remaining, 49);

  // Duplicate booking with same email is rejected
  const dupBooking = store.bookSeat({
    workshopId: created.workshop.id,
    attendeeName: 'Samira K.',
    attendeeEmail: 'SAMIRA@example.com'
  });
  assert.strictEqual(dupBooking.ok, false);
  assert.strictEqual(dupBooking.code, 'DUPLICATE_BOOKING');

  // 8. QR encode -> RGBA pixel image -> decode round-trip -> organizer lookup -> mark present
  const enc = QRCodec.encode(booking1.reservation.qrToken);
  const scale = 6;
  const q = 4;
  const size = (enc.size + q * 2) * scale;
  const rgba = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let r = 0; r < enc.size; r++) {
    for (let c = 0; c < enc.size; c++) {
      if (enc.modules[r][c]) {
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) {
            const idx = (((r + q) * scale + dy) * size + ((c + q) * scale + dx)) * 4;
            rgba[idx] = 24;
            rgba[idx + 1] = 24;
            rgba[idx + 2] = 27;
          }
        }
      }
    }
  }
  const decodedPayload = QRCodec.decodeImageData(rgba, size, size);
  assert.strictEqual(decodedPayload, booking1.reservation.qrToken);

  const lookup = store.lookupReservationByQr(decodedPayload);
  assert.strictEqual(lookup.ok, true);
  assert.strictEqual(lookup.verifiedToken, true);
  assert.strictEqual(lookup.reservation.attendeeName, 'Samira Kapoor');
  assert.strictEqual(lookup.workshop.title, 'Community Pottery');
  assert.ok(lookup.reservation.bookedAt);
  assert.strictEqual(lookup.reservation.checkedIn, false);

  // Tampered QR payload is rejected
  const tampered = decodedPayload.slice(0, -4) + '0000';
  const badLookup = store.lookupReservationByQr(tampered);
  assert.strictEqual(badLookup.ok, false);

  // Mark attendee as present
  const marked = store.markAttendeePresent(lookup.reservation.id);
  assert.strictEqual(marked.ok, true);
  assert.strictEqual(marked.reservation.checkedIn, true);
  assert.strictEqual(marked.reservation.checkedInBy, 'Jordan Alvarez');

  // Double check-in is gracefully prevented
  const doubleMark = store.markAttendeePresent(lookup.reservation.id);
  assert.strictEqual(doubleMark.ok, false);
  assert.strictEqual(doubleMark.code, 'ALREADY_PRESENT');

  // 9. Fill almost-full workshop (48/50 -> 50/50) and verify 51st booking is blocked
  const b49 = store.bookSeat({
    workshopId: 'ws-accessible-ux',
    attendeeName: 'Guest 49',
    attendeeEmail: 'guest49@example.com'
  });
  const b50 = store.bookSeat({
    workshopId: 'ws-accessible-ux',
    attendeeName: 'Guest 50',
    attendeeEmail: 'guest50@example.com'
  });
  assert.strictEqual(b49.ok, true);
  assert.strictEqual(b50.ok, true);
  assert.strictEqual(b50.workshop.stats.isFull, true);

  const b51 = store.bookSeat({
    workshopId: 'ws-accessible-ux',
    attendeeName: 'Guest 51',
    attendeeEmail: 'guest51@example.com'
  });
  assert.strictEqual(b51.ok, false);
  assert.strictEqual(b51.code, 'CAPACITY_FULL');

  // 10. Cannot shrink workshop capacity below bookedCount
  const shrinkErr = store.updateWorkshop('ws-accessible-ux', {
    title: 'Accessible Web Design & Keyboard UX',
    tutorName: 'Marcus Chen',
    date: '2026-12-15',
    startTime: '14:30',
    location: 'Central Library Auditorium B',
    capacity: 50
  });
  assert.strictEqual(shrinkErr.ok, true);

  const bumpUp = store.updateWorkshop('ws-accessible-ux', {
    title: 'Accessible Web Design & Keyboard UX',
    tutorName: 'Marcus Chen',
    date: '2026-12-15',
    startTime: '14:30',
    location: 'Central Library Auditorium B',
    capacity: 60
  });
  assert.strictEqual(bumpUp.ok, true);
  assert.strictEqual(bumpUp.workshop.stats.remaining, 10);

  // Add 1 more booking after expanding to 60, now 51 booked, try shrinking back to 50 -> fail
  store.bookSeat({
    workshopId: 'ws-accessible-ux',
    attendeeName: 'Guest 51b',
    attendeeEmail: 'guest51b@example.com'
  });
  const shrinkBelowBooked = store.updateWorkshop('ws-accessible-ux', {
    title: 'Accessible Web Design & Keyboard UX',
    tutorName: 'Marcus Chen',
    date: '2026-12-15',
    startTime: '14:30',
    location: 'Central Library Auditorium B',
    capacity: 50
  });
  assert.strictEqual(shrinkBelowBooked.ok, false);
  assert.ok(shrinkBelowBooked.fieldErrors.capacity.includes('51'));

  console.log('All 10 OpenSeat verification scenarios PASSED!');
}

run();
