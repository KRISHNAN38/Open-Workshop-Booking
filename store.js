/**
 * OpenSeat Data Store & Business Logic
 * Handles workshops, free seat reservations, capacity enforcement (>= 50 min capacity),
 * unique QR reservation tokens, organizer authorization, and attendance check-in.
 */
(function (global) {
  'use strict';

  const STORAGE_KEY = 'openseat_state_v1';
  const MIN_CAPACITY = 50;
  const ORGANIZER_PASSCODE = 'TUTOR-2026';

  function computeChecksum(id, workshopId) {
    const str = `${id}::${workshopId}::OPENSEAT_V1`;
    let h1 = 0x811c9dc5;
    let h2 = 0x12345678;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 ^= ch;
      h1 = Math.imul(h1, 0x01000193);
      h2 = Math.imul(h2 ^ ch, 0x85ebca6b);
    }
    const hex1 = (h1 >>> 0).toString(16).padStart(8, '0').slice(0, 4);
    const hex2 = (h2 >>> 0).toString(16).padStart(8, '0').slice(0, 4);
    return `${hex1}${hex2}`;
  }

  function buildQrToken(id, workshopId) {
    return `OPENSEAT|1|${id}|${workshopId}|${computeChecksum(id, workshopId)}`;
  }

  function generateReservationId(existingSet) {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const part = (len) => {
      let out = '';
      for (let i = 0; i < len; i++) {
        out += chars[Math.floor(Math.random() * chars.length)];
      }
      return out;
    };
    let id;
    do {
      id = `OS-${part(4)}-${part(4)}`;
    } while (existingSet && existingSet.has(id));
    return id;
  }

  function generateWorkshopId(title) {
    const slug = String(title || 'workshop')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 24);
    const suffix = Math.random().toString(36).slice(2, 6);
    return `ws-${slug || 'session'}-${suffix}`;
  }

  function buildSeedData() {
    const workshops = [
      {
        id: 'ws-urban-sketch',
        title: 'Urban Sketching & Ink Perspectives',
        tutorName: 'Elena Vance',
        date: '2026-12-12',
        startTime: '10:00',
        location: 'Civic Arts Studio, Room 204',
        capacity: 50,
        category: 'Design & Craft',
        description: 'Learn foundational two-point perspective, loose ink linework, and quick watercolor washes for sketching neighborhood architecture.',
        createdAt: '2026-11-28T09:30:00.000Z'
      },
      {
        id: 'ws-accessible-ux',
        title: 'Accessible Web Design & Keyboard UX',
        tutorName: 'Marcus Chen',
        date: '2026-12-15',
        startTime: '14:30',
        location: 'Central Library Auditorium B',
        capacity: 50,
        category: 'Technology',
        description: 'Practical techniques for building inclusive digital interfaces, semantic landmarks, color-contrast systems, and focus management.',
        createdAt: '2026-11-29T11:15:00.000Z'
      },
      {
        id: 'ws-python-civic',
        title: 'Python & Civic Data Storytelling',
        tutorName: 'Priya Nair',
        date: '2026-12-18',
        startTime: '18:00',
        location: 'Maker Commons Hall, Floor 2',
        capacity: 50,
        category: 'Data & Code',
        description: 'Clean public datasets, discover local trends, and turn raw spreadsheets into clear visual stories for community advocacy.',
        createdAt: '2026-11-25T16:00:00.000Z'
      },
      {
        id: 'ws-public-speaking',
        title: 'Public Speaking & Community Facilitation',
        tutorName: 'Devon Brooks',
        date: '2026-12-20',
        startTime: '11:00',
        location: 'Harborview Community Center, Main Hall',
        capacity: 75,
        category: 'Leadership',
        description: 'Build confidence speaking in front of groups, structure memorable talks, and facilitate productive town-hall discussions.',
        createdAt: '2026-11-30T13:45:00.000Z'
      }
    ];

    const firstNames = [
      'Amina', 'Lucas', 'Sofia', 'Noah', 'Hana', 'Mateo', 'Chloe', 'Ethan',
      'Zara', 'Liam', 'Nadia', 'Oliver', 'Mei', 'Caleb', 'Tariq', 'Freya'
    ];
    const lastNames = [
      'Patel', 'Rivera', 'Kim', 'Okafor', 'Bennett', 'Nakamura', 'Silva', 'Hassan',
      'Wright', 'Kowalski', 'Alvarez', 'Singh', 'Morales', 'Cho', 'Foster', 'Sato'
    ];

    const reservations = [];
    const usedIds = new Set();

    function seedForWorkshop(workshopId, count, checkedInCount, baseDayOffset) {
      for (let i = 0; i < count; i++) {
        const fn = firstNames[(i * 3 + baseDayOffset) % firstNames.length];
        const ln = lastNames[(i * 5 + baseDayOffset) % lastNames.length];
        const id = `OS-${workshopId.slice(3, 7).toUpperCase()}-${String(1000 + i)}`;
        usedIds.add(id);
        const bookedDate = new Date(Date.UTC(2026, 11, 1 + (i % 2), 9 + (i % 10), (i * 7) % 60));
        const checkedIn = i < checkedInCount;
        reservations.push({
          id,
          workshopId,
          attendeeName: `${fn} ${ln}`,
          attendeeEmail: `${fn.toLowerCase()}.${ln.toLowerCase()}${i + 1}@example.org`,
          attendeeNote: '',
          bookedAt: bookedDate.toISOString(),
          qrToken: buildQrToken(id, workshopId),
          checkedIn,
          checkedInAt: checkedIn ? new Date(bookedDate.getTime() + 3600000).toISOString() : null,
          checkedInBy: checkedIn ? 'Elena Vance' : null,
          status: 'confirmed'
        });
      }
    }

    // 14/50 booked (36 remaining)
    seedForWorkshop('ws-urban-sketch', 14, 3, 1);
    // 48/50 booked (2 remaining - almost full)
    seedForWorkshop('ws-accessible-ux', 48, 0, 4);
    // 50/50 booked (0 remaining - full capacity)
    seedForWorkshop('ws-python-civic', 50, 0, 7);
    // 19/75 booked (56 remaining)
    seedForWorkshop('ws-public-speaking', 19, 2, 11);

    return {
      workshops,
      reservations,
      myReservationIds: [],
      organizer: {
        authorized: false,
        name: '',
        email: '',
        authorizedAt: null
      }
    };
  }

  function createStore(storageAdapter) {
    const storage = storageAdapter || (typeof localStorage !== 'undefined' ? localStorage : null);
    let state = loadState();

    function loadState() {
      if (storage) {
        try {
          const raw = storage.getItem(STORAGE_KEY);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && Array.isArray(parsed.workshops) && Array.isArray(parsed.reservations)) {
              return {
                workshops: parsed.workshops,
                reservations: parsed.reservations,
                myReservationIds: Array.isArray(parsed.myReservationIds) ? parsed.myReservationIds : [],
                organizer: parsed.organizer || { authorized: false, name: '', email: '', authorizedAt: null }
              };
            }
          }
        } catch (_) {
          // Fall back to fresh seed data
        }
      }
      const seeded = buildSeedData();
      saveState(seeded);
      return seeded;
    }

    function saveState(nextState = state) {
      if (storage) {
        try {
          storage.setItem(STORAGE_KEY, JSON.stringify(nextState));
        } catch (_) {
          // Ignore storage quota errors
        }
      }
    }

    function getState() {
      return state;
    }

    function getWorkshopReservations(workshopId) {
      return state.reservations.filter(r => r.workshopId === workshopId && r.status !== 'cancelled');
    }

    function getWorkshopStats(workshopId) {
      const workshop = state.workshops.find(w => w.id === workshopId);
      if (!workshop) return null;
      const list = getWorkshopReservations(workshopId);
      const bookedCount = list.length;
      const checkedInCount = list.filter(r => r.checkedIn).length;
      const remaining = Math.max(0, workshop.capacity - bookedCount);
      const isFull = bookedCount >= workshop.capacity;
      return {
        capacity: workshop.capacity,
        bookedCount,
        checkedInCount,
        remaining,
        isFull,
        fillPercent: workshop.capacity > 0 ? Math.min(100, Math.round((bookedCount / workshop.capacity) * 100)) : 0
      };
    }

    function listWorkshops() {
      return state.workshops
        .map(w => ({ ...w, stats: getWorkshopStats(w.id) }))
        .sort((a, b) => `${a.date}T${a.startTime}`.localeCompare(`${b.date}T${b.startTime}`));
    }

    function getWorkshopById(id) {
      const w = state.workshops.find(item => item.id === id);
      return w ? { ...w, stats: getWorkshopStats(w.id) } : null;
    }

    function authorizeOrganizer({ name, email, passcode }) {
      const cleanName = String(name || '').trim();
      const cleanEmail = String(email || '').trim();
      const cleanPass = String(passcode || '').trim().toUpperCase();

      if (!cleanName) {
        return { ok: false, error: 'Please enter the organizer or tutor name.' };
      }
      if (cleanPass !== ORGANIZER_PASSCODE) {
        return { ok: false, error: `Invalid organizer passcode. Use demo passcode "${ORGANIZER_PASSCODE}".` };
      }

      state.organizer = {
        authorized: true,
        name: cleanName,
        email: cleanEmail || 'organizer@openseat.local',
        authorizedAt: new Date().toISOString()
      };
      saveState();
      return { ok: true, organizer: state.organizer };
    }

    function signOutOrganizer() {
      state.organizer = { authorized: false, name: '', email: '', authorizedAt: null };
      saveState();
    }

    function validateWorkshopInput(input, existingWorkshopId = null) {
      const title = String(input.title || '').trim();
      const tutorName = String(input.tutorName || '').trim();
      const date = String(input.date || '').trim();
      const startTime = String(input.startTime || '').trim();
      const location = String(input.location || '').trim();
      const category = String(input.category || 'Community').trim();
      const description = String(input.description || '').trim();
      const rawCap = Number(input.capacity);

      const fieldErrors = {};
      if (!title) fieldErrors.title = 'Workshop title is required.';
      if (!tutorName) fieldErrors.tutorName = 'Tutor name is required.';
      if (!date) fieldErrors.date = 'Workshop date is required.';
      if (!startTime) fieldErrors.startTime = 'Start time is required.';
      if (!location) fieldErrors.location = 'Location is required.';

      if (!Number.isInteger(rawCap) || Number.isNaN(rawCap)) {
        fieldErrors.capacity = 'Seat capacity must be a whole number.';
      } else if (rawCap < MIN_CAPACITY) {
        fieldErrors.capacity = `Minimum seat capacity is ${MIN_CAPACITY} seats per workshop.`;
      } else if (existingWorkshopId) {
        const stats = getWorkshopStats(existingWorkshopId);
        if (stats && rawCap < stats.bookedCount) {
          fieldErrors.capacity = `Capacity cannot be lower than the ${stats.bookedCount} seats already booked.`;
        }
      }

      if (Object.keys(fieldErrors).length > 0) {
        const firstMsg = Object.values(fieldErrors)[0];
        return { ok: false, error: firstMsg, fieldErrors };
      }

      return {
        ok: true,
        data: {
          title,
          tutorName,
          date,
          startTime,
          location,
          capacity: rawCap,
          category: category || 'Community',
          description
        }
      };
    }

    function createWorkshop(input) {
      if (!state.organizer.authorized) {
        return { ok: false, code: 'UNAUTHORIZED', error: 'Organizer authorization is required to create workshops.' };
      }
      const checked = validateWorkshopInput(input);
      if (!checked.ok) return checked;

      const workshop = {
        id: generateWorkshopId(checked.data.title),
        ...checked.data,
        createdAt: new Date().toISOString()
      };
      state.workshops.push(workshop);
      saveState();
      return { ok: true, workshop: { ...workshop, stats: getWorkshopStats(workshop.id) } };
    }

    function updateWorkshop(id, input) {
      if (!state.organizer.authorized) {
        return { ok: false, code: 'UNAUTHORIZED', error: 'Organizer authorization is required to edit workshops.' };
      }
      const idx = state.workshops.findIndex(w => w.id === id);
      if (idx === -1) {
        return { ok: false, error: 'Workshop not found.' };
      }
      const checked = validateWorkshopInput(input, id);
      if (!checked.ok) return checked;

      state.workshops[idx] = {
        ...state.workshops[idx],
        ...checked.data
      };
      saveState();
      return { ok: true, workshop: { ...state.workshops[idx], stats: getWorkshopStats(id) } };
    }

    function deleteWorkshop(id) {
      if (!state.organizer.authorized) {
        return { ok: false, code: 'UNAUTHORIZED', error: 'Organizer authorization is required to remove workshops.' };
      }
      const exists = state.workshops.some(w => w.id === id);
      if (!exists) return { ok: false, error: 'Workshop not found.' };
      state.workshops = state.workshops.filter(w => w.id !== id);
      const removedIds = new Set(state.reservations.filter(r => r.workshopId === id).map(r => r.id));
      state.reservations = state.reservations.filter(r => r.workshopId !== id);
      state.myReservationIds = state.myReservationIds.filter(rid => !removedIds.has(rid));
      saveState();
      return { ok: true };
    }

    function bookSeat({ workshopId, attendeeName, attendeeEmail, attendeeNote }) {
      const name = String(attendeeName || '').trim();
      const email = String(attendeeEmail || '').trim();
      const note = String(attendeeNote || '').trim();

      if (!name) {
        return { ok: false, code: 'INVALID_INPUT', error: 'Please enter your full name.' };
      }
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return { ok: false, code: 'INVALID_INPUT', error: 'Please enter a valid email address.' };
      }

      const workshop = state.workshops.find(w => w.id === workshopId);
      if (!workshop) {
        return { ok: false, code: 'NOT_FOUND', error: 'The selected workshop could not be found.' };
      }

      const stats = getWorkshopStats(workshopId);
      if (stats.isFull) {
        return {
          ok: false,
          code: 'CAPACITY_FULL',
          error: `"${workshop.title}" has reached full capacity (${stats.capacity}/${stats.capacity} seats booked). No more seats are available.`
        };
      }

      const duplicate = state.reservations.find(
        r => r.workshopId === workshopId &&
          r.status !== 'cancelled' &&
          r.attendeeEmail.toLowerCase() === email.toLowerCase()
      );
      if (duplicate) {
        if (!state.myReservationIds.includes(duplicate.id)) {
          state.myReservationIds.unshift(duplicate.id);
          saveState();
        }
        return {
          ok: false,
          code: 'DUPLICATE_BOOKING',
          error: 'This email already has a confirmed seat for this workshop.',
          existingReservation: duplicate,
          workshop
        };
      }

      const existingIds = new Set(state.reservations.map(r => r.id));
      const id = generateReservationId(existingIds);
      const reservation = {
        id,
        workshopId,
        attendeeName: name,
        attendeeEmail: email,
        attendeeNote: note,
        bookedAt: new Date().toISOString(),
        qrToken: buildQrToken(id, workshopId),
        checkedIn: false,
        checkedInAt: null,
        checkedInBy: null,
        status: 'confirmed'
      };

      state.reservations.unshift(reservation);
      state.myReservationIds.unshift(id);
      saveState();

      return {
        ok: true,
        reservation,
        workshop: { ...workshop, stats: getWorkshopStats(workshopId) }
      };
    }

    function parseQrInput(rawInput) {
      const text = String(rawInput || '').trim();
      if (!text) return { ok: false, error: 'Empty QR code or reservation code.' };

      if (text.startsWith('OPENSEAT|')) {
        const parts = text.split('|');
        if (parts.length !== 5 || parts[1] !== '1') {
          return { ok: false, error: 'Unrecognized OpenSeat QR format.' };
        }
        const [, , id, workshopId, checksum] = parts;
        if (computeChecksum(id, workshopId) !== checksum) {
          return { ok: false, error: 'QR verification failed: invalid or tampered reservation signature.' };
        }
        return { ok: true, id, workshopId, verifiedToken: true };
      }

      // Direct reservation code lookup (e.g. OS-XXXX-XXXX)
      return { ok: true, id: text.toUpperCase(), workshopId: null, verifiedToken: false };
    }

    function lookupReservationByQr(rawInput) {
      if (!state.organizer.authorized) {
        return {
          ok: false,
          code: 'UNAUTHORIZED',
          error: 'Only authorized organizers/tutors can scan reservation QR codes and verify attendance.'
        };
      }

      const parsed = parseQrInput(rawInput);
      if (!parsed.ok) {
        return { ok: false, code: 'INVALID_QR', error: parsed.error };
      }

      const reservation = state.reservations.find(
        r => r.id.toUpperCase() === parsed.id.toUpperCase()
      );
      if (!reservation) {
        return {
          ok: false,
          code: 'NOT_FOUND',
          error: `No reservation found matching code "${parsed.id}".`
        };
      }
      if (parsed.workshopId && reservation.workshopId !== parsed.workshopId) {
        return {
          ok: false,
          code: 'INVALID_QR',
          error: 'QR workshop mismatch: token does not match stored reservation.'
        };
      }

      const workshop = getWorkshopById(reservation.workshopId);
      if (!workshop) {
        return {
          ok: false,
          code: 'WORKSHOP_MISSING',
          error: 'The workshop for this reservation no longer exists.'
        };
      }

      return { ok: true, reservation, workshop, verifiedToken: parsed.verifiedToken };
    }

    function markAttendeePresent(reservationId) {
      if (!state.organizer.authorized) {
        return {
          ok: false,
          code: 'UNAUTHORIZED',
          error: 'Organizer authorization is required to mark an attendee as present.'
        };
      }

      const reservation = state.reservations.find(r => r.id === reservationId);
      if (!reservation) {
        return { ok: false, code: 'NOT_FOUND', error: 'Reservation not found.' };
      }

      const workshop = getWorkshopById(reservation.workshopId);
      if (reservation.checkedIn) {
        return {
          ok: false,
          code: 'ALREADY_PRESENT',
          error: `${reservation.attendeeName} was already marked present.`,
          reservation,
          workshop
        };
      }

      reservation.checkedIn = true;
      reservation.checkedInAt = new Date().toISOString();
      reservation.checkedInBy = state.organizer.name;
      saveState();

      return {
        ok: true,
        reservation,
        workshop: getWorkshopById(reservation.workshopId)
      };
    }

    function undoCheckIn(reservationId) {
      if (!state.organizer.authorized) {
        return { ok: false, code: 'UNAUTHORIZED', error: 'Organizer authorization is required.' };
      }
      const reservation = state.reservations.find(r => r.id === reservationId);
      if (!reservation) return { ok: false, error: 'Reservation not found.' };
      reservation.checkedIn = false;
      reservation.checkedInAt = null;
      reservation.checkedInBy = null;
      saveState();
      return { ok: true, reservation, workshop: getWorkshopById(reservation.workshopId) };
    }

    function getMyPasses() {
      return state.myReservationIds
        .map(id => state.reservations.find(r => r.id === id))
        .filter(Boolean)
        .map(r => ({ reservation: r, workshop: getWorkshopById(r.workshopId) }))
        .filter(item => item.workshop);
    }

    function getReservationWithWorkshop(reservationId) {
      const reservation = state.reservations.find(r => r.id === reservationId);
      if (!reservation) return null;
      const workshop = getWorkshopById(reservation.workshopId);
      if (!workshop) return null;
      return { reservation, workshop };
    }

    function resetDemoData() {
      state = buildSeedData();
      saveState();
      return state;
    }

    return {
      MIN_CAPACITY,
      ORGANIZER_PASSCODE,
      getState,
      listWorkshops,
      getWorkshopById,
      getWorkshopReservations,
      getWorkshopStats,
      authorizeOrganizer,
      signOutOrganizer,
      createWorkshop,
      updateWorkshop,
      deleteWorkshop,
      bookSeat,
      lookupReservationByQr,
      markAttendeePresent,
      undoCheckIn,
      getMyPasses,
      getReservationWithWorkshop,
      resetDemoData,
      buildQrToken
    };
  }

  const api = {
    MIN_CAPACITY,
    ORGANIZER_PASSCODE,
    createStore,
    computeChecksum,
    buildQrToken
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    global.OpenSeatStore = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
