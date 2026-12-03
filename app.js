/**
 * OpenSeat UI Controller
 * Connects QRCodec + OpenSeatStore to the responsive Attendee & Organizer interfaces.
 */
(function () {
  'use strict';

  const store = window.OpenSeatStore.createStore();

  const ui = {
    activeView: 'browse',
    activeOrgTab: 'workshops',
    searchQuery: '',
    availabilityFilter: 'all',
    sortBy: 'date',
    rosterWorkshopId: '',
    rosterSearch: '',
    rosterStatus: 'all',
    passesScannerOpen: false,
    modalScannerOpen: false,
    activePassId: null,
    activeScannerResult: null,
    activeScannerError: null,
    cameraStream: null,
    cameraTimer: null,
    activeCameraTarget: null
  };

  // --- Helpers ---
  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDate(dateStr) {
    if (!dateStr) return 'TBD';
    const [y, m, d] = dateStr.split('-').map(Number);
    if (!y || !m || !d) return dateStr;
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC'
    });
  }

  function formatTime(timeStr) {
    if (!timeStr) return 'TBD';
    const [hStr, mStr] = timeStr.split(':');
    const h = Number(hStr);
    const m = Number(mStr || 0);
    if (Number.isNaN(h)) return timeStr;
    const period = h >= 12 ? 'PM' : 'AM';
    const h12 = h % 12 || 12;
    return `${h12}:${String(m).padStart(2, '0')} ${period}`;
  }

  function formatDateTime(isoStr) {
    if (!isoStr) return 'N/A';
    const dt = new Date(isoStr);
    if (Number.isNaN(dt.getTime())) return isoStr;
    return dt.toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short'
    });
  }

  function showToast(message, variant = 'info') {
    const region = document.getElementById('global-toast-region');
    if (!region) return;
    const el = document.createElement('div');
    el.className = `toast toast-${variant}`;
    el.innerHTML = `<span>${escapeHtml(message)}</span>`;
    region.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 3800);
  }

  function stopCamera() {
    if (ui.cameraTimer) {
      clearInterval(ui.cameraTimer);
      ui.cameraTimer = null;
    }
    if (ui.cameraStream) {
      ui.cameraStream.getTracks().forEach(t => t.stop());
      ui.cameraStream = null;
    }
    ui.activeCameraTarget = null;
  }

  // --- Navigation & Shell ---
  function setActiveView(viewName) {
    stopCamera();
    ui.activeView = viewName;

    document.querySelectorAll('.view-section').forEach(sec => {
      sec.hidden = sec.id !== `view-${viewName}`;
    });
    document.querySelectorAll('.nav-tab').forEach(btn => {
      const isAct = btn.dataset.nav === viewName;
      btn.classList.toggle('is-active', isAct);
      btn.setAttribute('aria-current', isAct ? 'page' : 'false');
    });

    renderAll();
  }

  function setActiveOrgTab(tabName) {
    stopCamera();
    ui.activeOrgTab = tabName;
    document.querySelectorAll('.subnav-tab').forEach(btn => {
      const active = btn.dataset.orgTab === tabName;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    document.querySelectorAll('.org-panel').forEach(panel => {
      panel.hidden = panel.id !== `org-panel-${tabName}`;
    });
    renderOrganizerSection();
  }

  function renderHeader() {
    const state = store.getState();
    const myPasses = store.getMyPasses();
    const countEl = document.getElementById('nav-passes-count');
    if (countEl) {
      countEl.textContent = String(myPasses.length);
      countEl.hidden = myPasses.length === 0;
    }

    const lockEl = document.getElementById('nav-org-lock');
    if (lockEl) {
      lockEl.textContent = state.organizer.authorized ? '🔓' : '🔒';
    }

    const roleArea = document.getElementById('header-role-area');
    if (!roleArea) return;
    if (state.organizer.authorized) {
      roleArea.innerHTML = `
        <span class="role-pill" title="Authorized Organizer">
          <span>Organizer: ${escapeHtml(state.organizer.name)}</span>
        </span>
        <button type="button" class="btn btn-ghost btn-sm" id="header-signout-btn">Sign Out</button>
      `;
      document.getElementById('header-signout-btn').addEventListener('click', () => {
        store.signOutOrganizer();
        stopCamera();
        ui.activeScannerResult = null;
        ui.activeScannerError = null;
        showToast('Organizer access locked.', 'info');
        renderAll();
      });
    } else {
      roleArea.innerHTML = `
        <button type="button" class="btn btn-secondary btn-sm" id="header-signin-btn">
          Organizer Sign In
        </button>
      `;
      document.getElementById('header-signin-btn').addEventListener('click', () => {
        setActiveView('organizer');
      });
    }
  }

  // --- View 1: Attendee Browse Workshops ---
  function renderBrowseView() {
    const workshops = store.listWorkshops();
    const openCount = workshops.filter(w => !w.stats.isFull).length;
    const totalSeatsLeft = workshops.reduce((s, w) => s + w.stats.remaining, 0);

    const heroStats = document.getElementById('browse-hero-stats');
    if (heroStats) {
      heroStats.innerHTML = `
        <div class="hero-stat-box">
          <strong>${workshops.length}</strong>
          <span>Free Workshops</span>
        </div>
        <div class="hero-stat-box">
          <strong>${openCount}</strong>
          <span>Open for Booking</span>
        </div>
        <div class="hero-stat-box">
          <strong>${totalSeatsLeft}</strong>
          <span>Seats Available</span>
        </div>
        <div class="hero-stat-box">
          <strong>$0</strong>
          <span>Always Free</span>
        </div>
      `;
    }

    const query = ui.searchQuery.trim().toLowerCase();
    let filtered = workshops.filter(w => {
      if (ui.availabilityFilter === 'open' && w.stats.isFull) return false;
      if (ui.availabilityFilter === 'full' && !w.stats.isFull) return false;
      if (!query) return true;
      return (
        w.title.toLowerCase().includes(query) ||
        w.tutorName.toLowerCase().includes(query) ||
        w.location.toLowerCase().includes(query) ||
        (w.category || '').toLowerCase().includes(query)
      );
    });

    if (ui.sortBy === 'seats') {
      filtered = [...filtered].sort((a, b) => b.stats.remaining - a.stats.remaining);
    } else if (ui.sortBy === 'title') {
      filtered = [...filtered].sort((a, b) => a.title.localeCompare(b.title));
    }

    const grid = document.getElementById('workshop-grid');
    if (!grid) return;

    if (filtered.length === 0) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1;">
          <h2>No workshops match your filters</h2>
          <p>Try clearing your search or switching the availability filter.</p>
          <button type="button" class="btn btn-secondary" id="clear-filters-btn">Show All Workshops</button>
        </div>
      `;
      document.getElementById('clear-filters-btn').addEventListener('click', () => {
        ui.searchQuery = '';
        ui.availabilityFilter = 'all';
        const searchEl = document.getElementById('workshop-search');
        if (searchEl) searchEl.value = '';
        document.querySelectorAll('.filter-chip').forEach(c => {
          c.classList.toggle('is-active', c.dataset.filter === 'all');
        });
        renderBrowseView();
      });
      return;
    }

    grid.innerHTML = filtered.map(w => {
      const s = w.stats;
      const isLow = !s.isFull && s.remaining <= 5;
      const statusBadge = s.isFull
        ? `<span class="badge badge-danger">Full Capacity</span>`
        : isLow
          ? `<span class="badge badge-warning">Only ${s.remaining} left</span>`
          : `<span class="badge badge-free">Free &bull; Open</span>`;

      const fillClass = s.isFull ? 'is-full' : isLow ? 'is-low' : '';
      const remLabel = s.isFull
        ? '0 seats left'
        : `${s.remaining} of ${s.capacity} seats left`;

      return `
        <article class="workshop-card ${s.isFull ? 'is-full' : ''}">
          <div class="card-badges">
            <span class="badge badge-neutral">${escapeHtml(w.category || 'Workshop')}</span>
            ${statusBadge}
          </div>

          <div>
            <h2 class="workshop-title">${escapeHtml(w.title)}</h2>
          </div>

          ${w.description ? `<p class="workshop-desc">${escapeHtml(w.description)}</p>` : ''}

          <ul class="meta-list">
            <li>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
              <span><strong>Tutor:</strong> ${escapeHtml(w.tutorName)}</span>
            </li>
            <li>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>
              <span>${escapeHtml(formatDate(w.date))} at ${escapeHtml(formatTime(w.startTime))}</span>
            </li>
            <li>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
              <span>${escapeHtml(w.location)}</span>
            </li>
          </ul>

          <div class="capacity-block">
            <div class="capacity-row">
              <span>${s.bookedCount} / ${s.capacity} booked</span>
              <span class="capacity-remaining ${fillClass || 'is-open'}">${remLabel}</span>
            </div>
            <div class="progress-track" aria-hidden="true">
              <div class="progress-fill ${fillClass}" style="width: ${s.fillPercent}%"></div>
            </div>
          </div>

          <button
            type="button"
            class="btn ${s.isFull ? 'btn-secondary' : 'btn-primary'} btn-block"
            data-open-workshop="${escapeHtml(w.id)}"
          >
            ${s.isFull ? 'Workshop Full — View Details' : 'Reserve Free Seat'}
          </button>
        </article>
      `;
    }).join('');

    grid.querySelectorAll('[data-open-workshop]').forEach(btn => {
      btn.addEventListener('click', () => {
        openWorkshopBookingModal(btn.dataset.openWorkshop);
      });
    });
  }

  // --- Booking Modal ---
  function openWorkshopBookingModal(workshopId) {
    const workshop = store.getWorkshopById(workshopId);
    if (!workshop) {
      showToast('Workshop not found.', 'error');
      return;
    }

    const modal = document.getElementById('booking-modal');
    const body = document.getElementById('booking-modal-body');
    const s = workshop.stats;

    body.innerHTML = `
      <div class="modal-header">
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <span class="badge badge-neutral">${escapeHtml(workshop.category || 'Workshop')}</span>
          <span class="badge ${s.isFull ? 'badge-danger' : 'badge-free'}">
            ${s.isFull ? 'Full Capacity' : 'Free Admission ($0)'}
          </span>
        </div>
        <h2 id="bm-title">${escapeHtml(workshop.title)}</h2>
      </div>

      ${workshop.description ? `<p style="margin:0 0 14px; color:var(--ink-secondary);">${escapeHtml(workshop.description)}</p>` : ''}

      <div class="card" style="background:var(--bg); margin-bottom:16px;">
        <ul class="meta-list">
          <li><strong>Tutor:</strong> ${escapeHtml(workshop.tutorName)}</li>
          <li><strong>Date &amp; Time:</strong> ${escapeHtml(formatDate(workshop.date))} at ${escapeHtml(formatTime(workshop.startTime))}</li>
          <li><strong>Location:</strong> ${escapeHtml(workshop.location)}</li>
          <li><strong>Seat Capacity:</strong> ${s.bookedCount} booked of ${s.capacity} seats (${s.remaining} remaining)</li>
        </ul>
      </div>

      ${s.isFull ? `
        <div class="alert alert-error" role="alert">
          <strong>Workshop Full — Bookings Closed</strong>
          <span>This workshop has reached its maximum capacity of ${s.capacity} seats (${s.bookedCount}/${s.capacity} booked). No additional reservations can be accepted.</span>
        </div>
        <div class="form-actions" style="margin-top:16px;">
          <button type="button" class="btn btn-secondary" data-close-modal="booking-modal">Close</button>
        </div>
      ` : `
        <form id="seat-booking-form" class="stacked-form" novalidate>
          <div class="free-guarantee">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>
            <span>Free workshop reservation — no payment or card details required.</span>
          </div>

          <div class="form-row">
            <div class="form-field">
              <label for="bk-name">Full Name <span class="req">*</span></label>
              <input type="text" id="bk-name" placeholder="e.g., Jordan Lee" required />
            </div>
            <div class="form-field">
              <label for="bk-email">Email Address <span class="req">*</span></label>
              <input type="email" id="bk-email" placeholder="jordan@example.com" required />
            </div>
          </div>

          <div class="form-field">
            <label for="bk-note">Accessibility or Session Note (optional)</label>
            <input type="text" id="bk-note" placeholder="e.g., Front-row seating preferred" />
          </div>

          <div id="bk-form-error" class="alert alert-error" hidden role="alert"></div>

          <div class="form-actions">
            <button type="submit" class="btn btn-primary btn-lg">Confirm Free Seat</button>
            <button type="button" class="btn btn-ghost" data-close-modal="booking-modal">Cancel</button>
          </div>
        </form>
      `}
    `;

    openModal('booking-modal');

    const form = document.getElementById('seat-booking-form');
    if (form) {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const errBox = document.getElementById('bk-form-error');
        errBox.hidden = true;
        errBox.innerHTML = '';

        const res = store.bookSeat({
          workshopId: workshop.id,
          attendeeName: document.getElementById('bk-name').value,
          attendeeEmail: document.getElementById('bk-email').value,
          attendeeNote: document.getElementById('bk-note').value
        });

        if (!res.ok) {
          errBox.hidden = false;
          if (res.code === 'DUPLICATE_BOOKING' && res.existingReservation) {
            errBox.innerHTML = `
              <span>${escapeHtml(res.error)}</span>
              <div>
                <button type="button" class="btn btn-secondary btn-sm" id="bk-view-existing-btn">
                  View Existing QR Pass
                </button>
              </div>
            `;
            document.getElementById('bk-view-existing-btn').addEventListener('click', () => {
              closeModal('booking-modal');
              openPassModal(res.existingReservation.id, false);
            });
          } else {
            errBox.textContent = res.error;
            if (res.code === 'CAPACITY_FULL') {
              renderAll();
            }
          }
          return;
        }

        closeModal('booking-modal');
        renderAll();
        showToast(`Seat reserved for ${res.workshop.title}!`, 'success');
        openPassModal(res.reservation.id, true);
      });
    }
  }

  // --- Booking Confirmation / QR Pass Modal (with integrated QR-Scanner Control) ---
  function openPassModal(reservationId, isFreshBooking = false) {
    const item = store.getReservationWithWorkshop(reservationId);
    if (!item) {
      showToast('Reservation not found.', 'error');
      return;
    }

    ui.activePassId = reservationId;
    ui.modalScannerOpen = false;
    const modal = document.getElementById('pass-modal');
    const body = document.getElementById('pass-modal-body');

    renderPassModalContent(body, item, isFreshBooking);
    openModal('pass-modal');
  }

  function renderPassModalContent(container, item, isFreshBooking) {
    const { reservation, workshop } = item;
    const isPresent = reservation.checkedIn;

    container.innerHTML = `
      <div class="modal-header">
        <span class="badge ${isPresent ? 'badge-success' : 'badge-accent'}">
          ${isPresent ? 'Present — Checked In' : 'Confirmed Free Reservation'}
        </span>
        <h2 id="pm-title">${escapeHtml(workshop.title)}</h2>
      </div>

      ${isFreshBooking ? `
        <div class="alert alert-success" style="margin-bottom:16px;" role="status">
          <strong>Booking Confirmed! Your unique QR pass is ready.</strong>
          <span>No payment required ($0). Present this QR code to an authorized organizer at check-in.</span>
        </div>
      ` : ''}

      <div class="ticket-card">
        <div class="ticket-top">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
            <div>
              <strong style="font-size:1.05rem;">${escapeHtml(reservation.attendeeName)}</strong>
              <div style="font-size:0.84rem; color:var(--ink-secondary);">${escapeHtml(reservation.attendeeEmail)}</div>
            </div>
            <span class="badge ${isPresent ? 'badge-success' : 'badge-neutral'}">
              ${isPresent ? `Present (${escapeHtml(formatDateTime(reservation.checkedInAt))})` : 'Awaiting Check-In'}
            </span>
          </div>
        </div>

        <div class="ticket-body">
          <div class="qr-frame">
            <canvas id="modal-qr-canvas" aria-label="Unique QR code for reservation ${escapeHtml(reservation.id)}"></canvas>
            <span class="qr-code-label">${escapeHtml(reservation.id)}</span>
          </div>

          <div class="ticket-details">
            <dl>
              <div>
                <dt>Workshop &amp; Tutor</dt>
                <dd>${escapeHtml(workshop.title)} &bull; ${escapeHtml(workshop.tutorName)}</dd>
              </div>
              <div>
                <dt>Session Schedule &amp; Location</dt>
                <dd>${escapeHtml(formatDate(workshop.date))} at ${escapeHtml(formatTime(workshop.startTime))} &mdash; ${escapeHtml(workshop.location)}</dd>
              </div>
              <div>
                <dt>Booking Date &amp; Time</dt>
                <dd>${escapeHtml(formatDateTime(reservation.bookedAt))}</dd>
              </div>
              ${reservation.attendeeNote ? `
                <div>
                  <dt>Attendee Note</dt>
                  <dd>${escapeHtml(reservation.attendeeNote)}</dd>
                </div>
              ` : ''}
            </dl>
          </div>
        </div>

        <div class="ticket-actions">
          <button type="button" class="btn btn-primary btn-sm" id="pm-download-qr">Download QR Code (PNG)</button>
          <button type="button" class="btn btn-secondary btn-sm" id="pm-print-pass">Print Pass</button>
          <button type="button" class="btn btn-ghost btn-sm" id="pm-copy-code">Copy Reservation Code</button>
        </div>
      </div>

      <!-- Integrated QR-Scanner Control inside the Booking / QR-Code Interface -->
      <div class="inline-scanner-section">
        <div class="inline-scanner-head">
          <div>
            <strong style="font-size:0.96rem;">Organizer QR-Scanner Control</strong>
            <div style="font-size:0.82rem; color:var(--ink-muted);">
              Authorized organizers can scan reservation QR codes here to verify attendee identity and mark attendance.
            </div>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" id="pm-toggle-scanner-btn">
            ${ui.modalScannerOpen ? 'Hide QR Scanner' : 'Open QR Scanner'}
          </button>
        </div>

        <div id="pm-scanner-mount" style="margin-top:14px;" ${ui.modalScannerOpen ? '' : 'hidden'}></div>
      </div>
    `;

    const qrCanvas = document.getElementById('modal-qr-canvas');
    if (qrCanvas) {
      window.QRCodec.renderToCanvas(qrCanvas, reservation.qrToken, { scale: 6, quietZone: 4 });
    }

    document.getElementById('pm-download-qr').addEventListener('click', () => {
      downloadQrPng(reservation);
    });
    document.getElementById('pm-print-pass').addEventListener('click', () => {
      window.print();
    });
    document.getElementById('pm-copy-code').addEventListener('click', () => {
      copyText(reservation.id, 'Reservation code copied.');
    });

    const toggleBtn = document.getElementById('pm-toggle-scanner-btn');
    const scannerMount = document.getElementById('pm-scanner-mount');
    toggleBtn.addEventListener('click', () => {
      ui.modalScannerOpen = !ui.modalScannerOpen;
      if (!ui.modalScannerOpen) stopCamera();
      scannerMount.hidden = !ui.modalScannerOpen;
      toggleBtn.textContent = ui.modalScannerOpen ? 'Hide QR Scanner' : 'Open QR Scanner';
      if (ui.modalScannerOpen) {
        renderScannerComponent(scannerMount, {
          contextId: 'modal',
          quickTestToken: reservation.qrToken,
          onAttendanceChanged: () => {
            const refreshed = store.getReservationWithWorkshop(reservation.id);
            if (refreshed) renderPassModalContent(container, refreshed, false);
            renderAll();
          }
        });
      }
    });

    if (ui.modalScannerOpen) {
      renderScannerComponent(scannerMount, {
        contextId: 'modal',
        quickTestToken: reservation.qrToken,
        onAttendanceChanged: () => {
          const refreshed = store.getReservationWithWorkshop(reservation.id);
          if (refreshed) renderPassModalContent(container, refreshed, false);
          renderAll();
        }
      });
    }
  }

  function downloadQrPng(reservation) {
    const offscreen = document.createElement('canvas');
    window.QRCodec.renderToCanvas(offscreen, reservation.qrToken, { scale: 9, quietZone: 5 });
    const link = document.createElement('a');
    link.download = `OpenSeat-${reservation.id}.png`;
    link.href = offscreen.toDataURL('image/png');
    link.click();
    showToast(`Downloaded OpenSeat-${reservation.id}.png`, 'success');
  }

  function copyText(text, successMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        () => showToast(successMsg, 'success'),
        () => showToast(`Code: ${text}`, 'info')
      );
    } else {
      showToast(`Code: ${text}`, 'info');
    }
  }

  // --- View 2: My Passes & QR ---
  function renderPassesView() {
    const passes = store.getMyPasses();
    const listEl = document.getElementById('passes-list');
    const scannerPanel = document.getElementById('passes-scanner-panel');
    const toggleBtn = document.getElementById('passes-open-scanner-btn');

    if (scannerPanel) {
      scannerPanel.hidden = !ui.passesScannerOpen;
      if (ui.passesScannerOpen) {
        renderScannerComponent(scannerPanel, {
          contextId: 'passes',
          quickTestToken: passes[0]?.reservation?.qrToken || null,
          onAttendanceChanged: () => renderAll()
        });
      }
    }
    if (toggleBtn) {
      toggleBtn.textContent = ui.passesScannerOpen ? 'Close QR Scanner' : 'QR Check-In Scanner';
    }

    if (!listEl) return;

    if (passes.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1;">
          <h2>No reservations yet</h2>
          <p>Browse available free workshops and reserve a seat to generate your unique QR check-in pass.</p>
          <button type="button" class="btn btn-primary" id="empty-browse-btn">Browse Free Workshops</button>
        </div>
      `;
      document.getElementById('empty-browse-btn').addEventListener('click', () => setActiveView('browse'));
      return;
    }

    listEl.innerHTML = passes.map(({ reservation, workshop }) => `
      <article class="ticket-card">
        <div class="ticket-top">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:10px;">
            <div>
              <span class="badge ${reservation.checkedIn ? 'badge-success' : 'badge-free'}">
                ${reservation.checkedIn ? 'Present — Checked In' : 'Confirmed Free Seat'}
              </span>
              <h2 style="margin:8px 0 2px; font-size:1.12rem;">${escapeHtml(workshop.title)}</h2>
              <div style="font-size:0.84rem; color:var(--ink-secondary);">Tutor: ${escapeHtml(workshop.tutorName)}</div>
            </div>
          </div>
        </div>

        <div class="ticket-body">
          <div class="qr-frame">
            <canvas data-qr-for="${escapeHtml(reservation.id)}"></canvas>
            <span class="qr-code-label">${escapeHtml(reservation.id)}</span>
          </div>

          <div class="ticket-details">
            <dl>
              <div>
                <dt>Attendee</dt>
                <dd>${escapeHtml(reservation.attendeeName)} (${escapeHtml(reservation.attendeeEmail)})</dd>
              </div>
              <div>
                <dt>Session Time &amp; Venue</dt>
                <dd>${escapeHtml(formatDate(workshop.date))} &bull; ${escapeHtml(formatTime(workshop.startTime))}<br/>${escapeHtml(workshop.location)}</dd>
              </div>
              <div>
                <dt>Booked On</dt>
                <dd>${escapeHtml(formatDateTime(reservation.bookedAt))}</dd>
              </div>
            </dl>
          </div>
        </div>

        <div class="ticket-actions">
          <button type="button" class="btn btn-primary btn-sm" data-open-pass="${escapeHtml(reservation.id)}">
            Open Pass &amp; Scanner
          </button>
          <button type="button" class="btn btn-secondary btn-sm" data-download-pass="${escapeHtml(reservation.id)}">
            Download QR PNG
          </button>
          <button type="button" class="btn btn-ghost btn-sm" data-copy-token="${escapeHtml(reservation.qrToken)}">
            Copy QR Payload
          </button>
        </div>
      </article>
    `).join('');

    passes.forEach(({ reservation }) => {
      const canvas = listEl.querySelector(`canvas[data-qr-for="${reservation.id}"]`);
      if (canvas) {
        window.QRCodec.renderToCanvas(canvas, reservation.qrToken, { scale: 5, quietZone: 4 });
      }
    });

    listEl.querySelectorAll('[data-open-pass]').forEach(btn => {
      btn.addEventListener('click', () => openPassModal(btn.dataset.openPass, false));
    });
    listEl.querySelectorAll('[data-download-pass]').forEach(btn => {
      btn.addEventListener('click', () => {
        const item = store.getReservationWithWorkshop(btn.dataset.downloadPass);
        if (item) downloadQrPng(item.reservation);
      });
    });
    listEl.querySelectorAll('[data-copy-token]').forEach(btn => {
      btn.addEventListener('click', () => copyText(btn.dataset.copyToken, 'QR payload copied to clipboard.'));
    });
  }

  // --- Shared QR-Scanner Control Component ---
  function renderScannerComponent(mountEl, options = {}) {
    if (!mountEl) return;
    const state = store.getState();
    const ctxId = options.contextId || 'shared';

    if (!state.organizer.authorized) {
      mountEl.innerHTML = `
        <div class="scanner-auth-locked">
          <div>
            <span class="badge badge-warning">Organizer Authorization Required</span>
            <h3 style="margin:8px 0 4px;">Authorized Check-In Scanner</h3>
            <p style="margin:0; font-size:0.88rem; color:var(--ink-secondary);">
              Only an authorized organizer/tutor can scan reservation QR codes, view full check-in records, and mark attendees as present.
            </p>
          </div>
          <form class="stacked-form" id="inline-auth-form-${ctxId}">
            <div class="form-row">
              <div class="form-field">
                <label for="inline-org-name-${ctxId}">Organizer Name <span class="req">*</span></label>
                <input type="text" id="inline-org-name-${ctxId}" placeholder="e.g., Elena Vance" value="Elena Vance" required />
              </div>
              <div class="form-field">
                <label for="inline-org-pass-${ctxId}">Passcode <span class="req">*</span></label>
                <input type="password" id="inline-org-pass-${ctxId}" placeholder="TUTOR-2026" required />
              </div>
            </div>
            <div class="demo-hint-box">
              <span>Demo passcode: <code>TUTOR-2026</code></span>
              <button type="button" class="btn btn-ghost btn-sm" id="inline-demo-btn-${ctxId}">Quick Authorize Demo Organizer</button>
            </div>
            <div id="inline-auth-err-${ctxId}" class="alert alert-error" hidden role="alert"></div>
            <div class="form-actions">
              <button type="submit" class="btn btn-primary btn-sm">Authorize &amp; Unlock Scanner</button>
            </div>
          </form>
        </div>
      `;

      const form = document.getElementById(`inline-auth-form-${ctxId}`);
      const demoBtn = document.getElementById(`inline-demo-btn-${ctxId}`);
      const errBox = document.getElementById(`inline-auth-err-${ctxId}`);

      const handleAuth = (name, passcode) => {
        const res = store.authorizeOrganizer({ name, passcode });
        if (!res.ok) {
          errBox.hidden = false;
          errBox.textContent = res.error;
          return;
        }
        showToast(`Authorized as ${res.organizer.name}. Scanner unlocked.`, 'success');
        renderAll();
        renderScannerComponent(mountEl, options);
      };

      form.addEventListener('submit', (e) => {
        e.preventDefault();
        handleAuth(
          document.getElementById(`inline-org-name-${ctxId}`).value,
          document.getElementById(`inline-org-pass-${ctxId}`).value
        );
      });

      demoBtn.addEventListener('click', () => {
        handleAuth('Elena Vance', store.ORGANIZER_PASSCODE);
      });
      return;
    }

    const isCameraRunning = ui.cameraStream && ui.activeCameraTarget === ctxId;
    const sampleReservations = store.getState().reservations.slice(0, 3);

    mountEl.innerHTML = `
      <div class="scanner-shell">
        <div class="scanner-controls-pane">
          <div class="scanner-header">
            <h3>Scan Reservation QR Code</h3>
            <span class="badge badge-success">Organizer: ${escapeHtml(state.organizer.name)}</span>
          </div>

          <div class="camera-stage" id="cam-stage-${ctxId}">
            ${isCameraRunning ? `
              <video id="cam-video-${ctxId}" playsinline muted autoplay></video>
              <div class="camera-reticle" aria-hidden="true"></div>
            ` : `
              <div class="camera-placeholder">
                Camera preview is off. Start your device camera, upload a QR code PNG image, or paste a reservation code below.
              </div>
            `}
          </div>

          <div class="scanner-method-row">
            <button type="button" class="btn ${isCameraRunning ? 'btn-danger-outline' : 'btn-primary'} btn-sm" id="cam-toggle-${ctxId}">
              ${isCameraRunning ? 'Stop Camera' : 'Start Camera Scan'}
            </button>

            <label class="btn btn-secondary btn-sm file-upload-btn">
              Upload QR Image
              <input type="file" accept="image/*" id="qr-file-${ctxId}" />
            </label>

            ${options.quickTestToken ? `
              <button type="button" class="btn btn-ghost btn-sm" id="scan-this-pass-${ctxId}">
                Scan Displayed Pass
              </button>
            ` : ''}
          </div>

          <form class="manual-scan-form" id="manual-scan-${ctxId}">
            <label for="manual-code-${ctxId}" class="sr-only">QR payload or reservation code</label>
            <input
              type="text"
              id="manual-code-${ctxId}"
              placeholder="Paste QR payload or reservation code (e.g. OS-...)"
              autocomplete="off"
            />
            <button type="submit" class="btn btn-secondary btn-sm">Scan / Lookup</button>
          </form>

          ${sampleReservations.length > 0 ? `
            <div style="margin-top:12px; font-size:0.79rem; color:var(--ink-muted);">
              Quick sample check-in lookup:
              ${sampleReservations.map(r => `
                <button type="button" class="btn btn-ghost btn-sm" style="padding:2px 7px; min-height:26px; font-size:0.76rem;" data-sample-qr="${escapeHtml(r.qrToken)}">
                  ${escapeHtml(r.id)}
                </button>
              `).join('')}
            </div>
          ` : ''}
        </div>

        <div class="scanner-result-pane" id="scan-result-pane-${ctxId}">
          ${renderScannerResultMarkup(ctxId)}
        </div>
      </div>
    `;

    if (isCameraRunning) {
      const video = document.getElementById(`cam-video-${ctxId}`);
      if (video && ui.cameraStream) {
        video.srcObject = ui.cameraStream;
        video.play().catch(() => {});
      }
    }

    const processScannedPayload = (rawPayload) => {
      const lookup = store.lookupReservationByQr(rawPayload);
      if (!lookup.ok) {
        ui.activeScannerResult = null;
        ui.activeScannerError = lookup.error;
      } else {
        ui.activeScannerError = null;
        ui.activeScannerResult = lookup;
      }
      const pane = document.getElementById(`scan-result-pane-${ctxId}`);
      if (pane) {
        pane.innerHTML = renderScannerResultMarkup(ctxId);
        bindResultActions(ctxId, mountEl, options);
      }
    };

    bindResultActions(ctxId, mountEl, options);

    // Camera toggle
    document.getElementById(`cam-toggle-${ctxId}`).addEventListener('click', async () => {
      if (ui.cameraStream && ui.activeCameraTarget === ctxId) {
        stopCamera();
        renderScannerComponent(mountEl, options);
        return;
      }
      stopCamera();
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        ui.activeScannerResult = null;
        ui.activeScannerError = 'Camera access is unavailable in this browser/context. Use "Upload QR Image" or enter a reservation code.';
        renderScannerComponent(mountEl, options);
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        ui.cameraStream = stream;
        ui.activeCameraTarget = ctxId;
        renderScannerComponent(mountEl, options);

        const video = document.getElementById(`cam-video-${ctxId}`);
        ui.cameraTimer = setInterval(async () => {
          if (!video || video.readyState < 2) return;
          const decoded = await window.QRCodec.decodeSource(video);
          if (decoded) {
            stopCamera();
            showToast('QR code detected!', 'success');
            processScannedPayload(decoded);
            renderScannerComponent(mountEl, options);
          }
        }, 280);
      } catch (err) {
        ui.activeScannerResult = null;
        ui.activeScannerError = `Unable to start camera (${err.message || 'permission denied'}). Use "Upload QR Image" or enter a code manually.`;
        renderScannerComponent(mountEl, options);
      }
    });

    // Image file upload QR decoding
    document.getElementById(`qr-file-${ctxId}`).addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = async () => {
          const decoded = await window.QRCodec.decodeSource(img);
          if (!decoded) {
            ui.activeScannerResult = null;
            ui.activeScannerError = 'Could not detect a valid QR code in the uploaded image. Try a clearer QR image or paste the reservation code.';
            const pane = document.getElementById(`scan-result-pane-${ctxId}`);
            if (pane) pane.innerHTML = renderScannerResultMarkup(ctxId);
          } else {
            processScannedPayload(decoded);
          }
        };
        img.onerror = () => {
          ui.activeScannerResult = null;
          ui.activeScannerError = 'Failed to load the selected image file.';
          const pane = document.getElementById(`scan-result-pane-${ctxId}`);
          if (pane) pane.innerHTML = renderScannerResultMarkup(ctxId);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });

    // Manual lookup
    document.getElementById(`manual-scan-${ctxId}`).addEventListener('submit', (e) => {
      e.preventDefault();
      const val = document.getElementById(`manual-code-${ctxId}`).value;
      processScannedPayload(val);
    });

    // Scan currently displayed pass shortcut
    const scanThisBtn = document.getElementById(`scan-this-pass-${ctxId}`);
    if (scanThisBtn && options.quickTestToken) {
      scanThisBtn.addEventListener('click', () => {
        processScannedPayload(options.quickTestToken);
      });
    }

    mountEl.querySelectorAll('[data-sample-qr]').forEach(btn => {
      btn.addEventListener('click', () => {
        processScannedPayload(btn.dataset.sampleQr);
      });
    });
  }

  function renderScannerResultMarkup(ctxId) {
    if (ui.activeScannerError) {
      return `
        <div class="alert alert-error" role="alert">
          <strong>Scan / Verification Error</strong>
          <span>${escapeHtml(ui.activeScannerError)}</span>
        </div>
      `;
    }

    if (!ui.activeScannerResult) {
      return `
        <div class="scan-result-card">
          <strong style="font-size:0.95rem;">Ready to Verify Check-In</strong>
          <p style="margin:6px 0 0; font-size:0.86rem; color:var(--ink-secondary);">
            Scan an attendee’s QR code via camera, upload a QR pass PNG, or enter a reservation ID to inspect:
          </p>
          <ul style="margin:8px 0 0; padding-left:18px; font-size:0.84rem; color:var(--ink-secondary);">
            <li>Attendee identity &amp; reservation ID</li>
            <li>Workshop booked, tutor &amp; location</li>
            <li>Booking date and time</li>
            <li>Attendance check-in status</li>
          </ul>
        </div>
      `;
    }

    const { reservation, workshop, verifiedToken } = ui.activeScannerResult;
    const isPresent = reservation.checkedIn;

    return `
      <div class="scan-result-card">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
          <span class="badge ${verifiedToken ? 'badge-success' : 'badge-neutral'}">
            ${verifiedToken ? 'Verified QR Token' : 'Reservation Lookup'}
          </span>
          <span class="badge ${isPresent ? 'badge-success' : 'badge-warning'}">
            ${isPresent ? 'Present' : 'Not Yet Checked In'}
          </span>
        </div>

        <div class="scan-result-grid">
          <div class="scan-field">
            <div class="scan-field-label">Attendee Identity</div>
            <div class="scan-field-val">${escapeHtml(reservation.attendeeName)}</div>
            <div style="font-size:0.83rem; color:var(--ink-secondary);">
              ${escapeHtml(reservation.attendeeEmail)} &bull; <span class="mono-code">${escapeHtml(reservation.id)}</span>
            </div>
            ${reservation.attendeeNote ? `<div style="font-size:0.8rem; color:var(--ink-muted); margin-top:3px;">Note: ${escapeHtml(reservation.attendeeNote)}</div>` : ''}
          </div>

          <div class="scan-field">
            <div class="scan-field-label">Workshop Booked</div>
            <div class="scan-field-val">${escapeHtml(workshop.title)}</div>
            <div style="font-size:0.83rem; color:var(--ink-secondary);">
              Tutor: ${escapeHtml(workshop.tutorName)} &bull; ${escapeHtml(formatDate(workshop.date))} at ${escapeHtml(formatTime(workshop.startTime))}
              <br/>Location: ${escapeHtml(workshop.location)}
            </div>
          </div>

          <div class="scan-field">
            <div class="scan-field-label">Booking Date &amp; Time</div>
            <div class="scan-field-val">${escapeHtml(formatDateTime(reservation.bookedAt))}</div>
          </div>
        </div>

        ${isPresent ? `
          <div class="alert alert-success" role="status">
            <strong>Marked Present</strong>
            <span>Checked in on ${escapeHtml(formatDateTime(reservation.checkedInAt))} by ${escapeHtml(reservation.checkedInBy || 'Organizer')}.</span>
            <div style="margin-top:4px;">
              <button type="button" class="btn btn-ghost btn-sm" id="undo-checkin-btn-${ctxId}">Undo Check-In</button>
            </div>
          </div>
        ` : `
          <button type="button" class="btn btn-success btn-lg btn-block" id="mark-present-btn-${ctxId}">
            Mark Attendee as Present
          </button>
        `}
      </div>
    `;
  }

  function bindResultActions(ctxId, mountEl, options) {
    const markBtn = document.getElementById(`mark-present-btn-${ctxId}`);
    if (markBtn && ui.activeScannerResult) {
      markBtn.addEventListener('click', () => {
        const res = store.markAttendeePresent(ui.activeScannerResult.reservation.id);
        if (!res.ok) {
          ui.activeScannerError = res.error;
        } else {
          ui.activeScannerError = null;
          ui.activeScannerResult = { ...ui.activeScannerResult, reservation: res.reservation, workshop: res.workshop };
          showToast(`${res.reservation.attendeeName} marked present!`, 'success');
        }
        const pane = document.getElementById(`scan-result-pane-${ctxId}`);
        if (pane) {
          pane.innerHTML = renderScannerResultMarkup(ctxId);
          bindResultActions(ctxId, mountEl, options);
        }
        if (options.onAttendanceChanged) options.onAttendanceChanged();
      });
    }

    const undoBtn = document.getElementById(`undo-checkin-btn-${ctxId}`);
    if (undoBtn && ui.activeScannerResult) {
      undoBtn.addEventListener('click', () => {
        const res = store.undoCheckIn(ui.activeScannerResult.reservation.id);
        if (res.ok) {
          ui.activeScannerResult = { ...ui.activeScannerResult, reservation: res.reservation, workshop: res.workshop };
          showToast('Check-in reverted.', 'info');
          const pane = document.getElementById(`scan-result-pane-${ctxId}`);
          if (pane) {
            pane.innerHTML = renderScannerResultMarkup(ctxId);
            bindResultActions(ctxId, mountEl, options);
          }
          if (options.onAttendanceChanged) options.onAttendanceChanged();
        }
      });
    }
  }

  // --- View 3: Organizer Portal ---
  function renderOrganizerSection() {
    const state = store.getState();
    const authGate = document.getElementById('organizer-auth-gate');
    const workspace = document.getElementById('organizer-workspace');

    if (!state.organizer.authorized) {
      if (authGate) authGate.hidden = false;
      if (workspace) workspace.hidden = true;
      return;
    }

    if (authGate) authGate.hidden = true;
    if (workspace) workspace.hidden = false;

    const welcomeEl = document.getElementById('organizer-welcome-line');
    if (welcomeEl) {
      welcomeEl.textContent = `Signed in as ${state.organizer.name}. Create workshops (min. 50 seats), manage capacity, and check in attendees.`;
    }

    const workshops = store.listWorkshops();
    const totalCap = workshops.reduce((s, w) => s + w.capacity, 0);
    const totalBooked = workshops.reduce((s, w) => s + w.stats.bookedCount, 0);
    const totalPresent = workshops.reduce((s, w) => s + w.stats.checkedInCount, 0);

    const metricsEl = document.getElementById('organizer-metrics');
    if (metricsEl) {
      metricsEl.innerHTML = `
        <div class="metric-box"><span>Published Workshops</span><strong>${workshops.length}</strong></div>
        <div class="metric-box"><span>Total Seat Capacity</span><strong>${totalCap}</strong></div>
        <div class="metric-box"><span>Confirmed Bookings</span><strong>${totalBooked}</strong></div>
        <div class="metric-box"><span>Checked In Present</span><strong>${totalPresent}</strong></div>
      `;
    }

    if (ui.activeOrgTab === 'workshops') {
      renderManagedWorkshops(workshops);
    } else if (ui.activeOrgTab === 'scanner') {
      const mount = document.getElementById('organizer-scanner-mount');
      renderScannerComponent(mount, {
        contextId: 'organizer',
        onAttendanceChanged: () => renderOrganizerSection()
      });
    } else if (ui.activeOrgTab === 'roster') {
      renderAttendanceRoster(workshops);
    }
  }

  function renderManagedWorkshops(workshops) {
    const listEl = document.getElementById('organizer-workshop-list');
    const countLabel = document.getElementById('managed-count-label');
    if (countLabel) countLabel.textContent = `${workshops.length} workshop${workshops.length === 1 ? '' : 's'}`;
    if (!listEl) return;

    if (workshops.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state">
          <h3>No workshops created yet</h3>
          <p>Use the form to publish your first free workshop (minimum 50 seats).</p>
        </div>
      `;
      return;
    }

    listEl.innerHTML = workshops.map(w => {
      const s = w.stats;
      return `
        <article class="managed-item">
          <div class="managed-item-head">
            <div>
              <h3>${escapeHtml(w.title)}</h3>
              <span style="font-size:0.84rem; color:var(--ink-secondary);">Tutor: ${escapeHtml(w.tutorName)}</span>
            </div>
            <span class="badge ${s.isFull ? 'badge-danger' : 'badge-free'}">
              ${s.isFull ? 'Full Capacity' : `${s.remaining} seats left`}
            </span>
          </div>

          <div class="managed-item-meta">
            <span>📅 ${escapeHtml(formatDate(w.date))} &bull; ${escapeHtml(formatTime(w.startTime))}</span>
            <span>📍 ${escapeHtml(w.location)}</span>
            <span>🪑 ${s.bookedCount} / ${s.capacity} booked (${s.checkedInCount} present)</span>
          </div>

          <div class="progress-track" aria-hidden="true">
            <div class="progress-fill ${s.isFull ? 'is-full' : ''}" style="width:${s.fillPercent}%"></div>
          </div>

          <div class="managed-item-actions">
            <button type="button" class="btn btn-secondary btn-sm" data-org-roster="${escapeHtml(w.id)}">
              Attendance Roster (${s.bookedCount})
            </button>
            <button type="button" class="btn btn-ghost btn-sm" data-org-edit="${escapeHtml(w.id)}">
              Edit Details
            </button>
            <button type="button" class="btn btn-danger-outline btn-sm" data-org-delete="${escapeHtml(w.id)}">
              Delete
            </button>
          </div>
        </article>
      `;
    }).join('');

    listEl.querySelectorAll('[data-org-roster]').forEach(btn => {
      btn.addEventListener('click', () => {
        ui.rosterWorkshopId = btn.dataset.orgRoster;
        setActiveOrgTab('roster');
      });
    });

    listEl.querySelectorAll('[data-org-edit]').forEach(btn => {
      btn.addEventListener('click', () => loadWorkshopIntoForm(btn.dataset.orgEdit));
    });

    listEl.querySelectorAll('[data-org-delete]').forEach(btn => {
      btn.addEventListener('click', () => {
        const w = store.getWorkshopById(btn.dataset.orgDelete);
        if (!w) return;
        const confirmed = window.confirm(`Delete "${w.title}" and its ${w.stats.bookedCount} reservations?`);
        if (!confirmed) return;
        const res = store.deleteWorkshop(w.id);
        if (res.ok) {
          if (document.getElementById('wf-id').value === w.id) resetWorkshopForm();
          showToast(`Deleted "${w.title}".`, 'info');
          renderAll();
        }
      });
    });
  }

  function loadWorkshopIntoForm(id) {
    const w = store.getWorkshopById(id);
    if (!w) return;
    clearWorkshopFormErrors();
    document.getElementById('wf-id').value = w.id;
    document.getElementById('wf-title').value = w.title;
    document.getElementById('wf-tutor').value = w.tutorName;
    document.getElementById('wf-category').value = w.category || '';
    document.getElementById('wf-date').value = w.date;
    document.getElementById('wf-time').value = w.startTime;
    document.getElementById('wf-location').value = w.location;
    document.getElementById('wf-capacity').value = String(w.capacity);
    document.getElementById('wf-description').value = w.description || '';

    document.getElementById('workshop-form-title').textContent = 'Edit Workshop';
    document.getElementById('wf-submit-btn').textContent = 'Save Workshop Changes';
    document.getElementById('cancel-edit-workshop-btn').hidden = false;
    document.getElementById('wf-title').focus();
  }

  function resetWorkshopForm() {
    clearWorkshopFormErrors();
    document.getElementById('workshop-form').reset();
    document.getElementById('wf-id').value = '';
    document.getElementById('wf-capacity').value = String(store.MIN_CAPACITY);
    document.getElementById('workshop-form-title').textContent = 'Create New Free Workshop';
    document.getElementById('wf-submit-btn').textContent = 'Publish Free Workshop';
    document.getElementById('cancel-edit-workshop-btn').hidden = true;
  }

  function clearWorkshopFormErrors() {
    ['title', 'tutorName', 'date', 'startTime', 'location', 'capacity'].forEach(key => {
      const errEl = document.getElementById(`wf-err-${key}`);
      if (errEl) errEl.textContent = '';
    });
    const alertBox = document.getElementById('wf-form-alert');
    if (alertBox) {
      alertBox.hidden = true;
      alertBox.textContent = '';
      alertBox.className = 'alert';
    }
  }

  function renderAttendanceRoster(workshops) {
    const select = document.getElementById('roster-workshop-select');
    const summaryBar = document.getElementById('roster-summary-bar');
    const tableWrap = document.getElementById('roster-table-wrap');
    if (!select || !summaryBar || !tableWrap) return;

    if (workshops.length === 0) {
      select.innerHTML = '<option value="">No workshops available</option>';
      summaryBar.innerHTML = '';
      tableWrap.innerHTML = '<p class="muted-text">Create a workshop first to inspect its attendee roster.</p>';
      return;
    }

    if (!ui.rosterWorkshopId || !workshops.some(w => w.id === ui.rosterWorkshopId)) {
      ui.rosterWorkshopId = workshops[0].id;
    }

    select.innerHTML = workshops.map(w => `
      <option value="${escapeHtml(w.id)}" ${w.id === ui.rosterWorkshopId ? 'selected' : ''}>
        ${escapeHtml(w.title)} (${w.stats.bookedCount}/${w.capacity})
      </option>
    `).join('');

    const selectedWorkshop = workshops.find(w => w.id === ui.rosterWorkshopId);
    const allRes = store.getWorkshopReservations(selectedWorkshop.id);
    const q = ui.rosterSearch.trim().toLowerCase();
    const filtered = allRes.filter(r => {
      if (ui.rosterStatus === 'pending' && r.checkedIn) return false;
      if (ui.rosterStatus === 'present' && !r.checkedIn) return false;
      if (!q) return true;
      return (
        r.attendeeName.toLowerCase().includes(q) ||
        r.attendeeEmail.toLowerCase().includes(q) ||
        r.id.toLowerCase().includes(q)
      );
    });

    const stats = selectedWorkshop.stats;
    summaryBar.innerHTML = `
      <div>
        <strong>${escapeHtml(selectedWorkshop.title)}</strong> &bull;
        ${escapeHtml(formatDate(selectedWorkshop.date))} at ${escapeHtml(formatTime(selectedWorkshop.startTime))}
      </div>
      <div>
        <strong>${stats.bookedCount} / ${stats.capacity}</strong> booked &bull;
        <strong style="color:var(--success);">${stats.checkedInCount}</strong> marked present
      </div>
    `;

    if (filtered.length === 0) {
      tableWrap.innerHTML = `
        <div class="empty-state" style="padding:24px;">
          <p style="margin:0;">No attendee reservations match your current filter.</p>
        </div>
      `;
      return;
    }

    tableWrap.innerHTML = `
      <table class="roster-table">
        <thead>
          <tr>
            <th>Attendee</th>
            <th>Reservation Code</th>
            <th>Booking Date &amp; Time</th>
            <th>Attendance</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          ${filtered.map(r => `
            <tr>
              <td>
                <strong>${escapeHtml(r.attendeeName)}</strong><br/>
                <span style="font-size:0.8rem; color:var(--ink-secondary);">${escapeHtml(r.attendeeEmail)}</span>
              </td>
              <td><span class="mono-code">${escapeHtml(r.id)}</span></td>
              <td>${escapeHtml(formatDateTime(r.bookedAt))}</td>
              <td>
                ${r.checkedIn
                  ? `<span class="badge badge-success">Present</span><div style="font-size:0.75rem; color:var(--ink-muted);">${escapeHtml(formatDateTime(r.checkedInAt))}</div>`
                  : `<span class="badge badge-neutral">Confirmed</span>`}
              </td>
              <td>
                <div style="display:flex; gap:6px; flex-wrap:wrap;">
                  ${r.checkedIn
                    ? `<button type="button" class="btn btn-ghost btn-sm" data-roster-undo="${escapeHtml(r.id)}">Undo</button>`
                    : `<button type="button" class="btn btn-success btn-sm" data-roster-present="${escapeHtml(r.id)}">Mark Present</button>`}
                  <button type="button" class="btn btn-secondary btn-sm" data-roster-scan="${escapeHtml(r.qrToken)}">
                    Inspect in Scanner
                  </button>
                </div>
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;

    tableWrap.querySelectorAll('[data-roster-present]').forEach(btn => {
      btn.addEventListener('click', () => {
        const res = store.markAttendeePresent(btn.dataset.rosterPresent);
        if (res.ok) {
          showToast(`${res.reservation.attendeeName} marked present.`, 'success');
          renderAll();
        }
      });
    });

    tableWrap.querySelectorAll('[data-roster-undo]').forEach(btn => {
      btn.addEventListener('click', () => {
        const res = store.undoCheckIn(btn.dataset.rosterUndo);
        if (res.ok) {
          showToast('Check-in undone.', 'info');
          renderAll();
        }
      });
    });

    tableWrap.querySelectorAll('[data-roster-scan]').forEach(btn => {
      btn.addEventListener('click', () => {
        const lookup = store.lookupReservationByQr(btn.dataset.rosterScan);
        ui.activeScannerResult = lookup.ok ? lookup : null;
        ui.activeScannerError = lookup.ok ? null : lookup.error;
        setActiveOrgTab('scanner');
      });
    });
  }

  // --- Modal Utilities ---
  function openModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    if (id === 'pass-modal') stopCamera();
    el.hidden = true;
    if (
      document.getElementById('booking-modal').hidden &&
      document.getElementById('pass-modal').hidden
    ) {
      document.body.style.overflow = '';
    }
  }

  // --- Render Master ---
  function renderAll() {
    renderHeader();
    if (ui.activeView === 'browse') renderBrowseView();
    else if (ui.activeView === 'passes') renderPassesView();
    else if (ui.activeView === 'organizer') renderOrganizerSection();
  }

  // --- Initial Event Wiring ---
  function init() {
    // Top Navigation
    document.querySelectorAll('[data-nav]').forEach(btn => {
      btn.addEventListener('click', () => setActiveView(btn.dataset.nav));
    });

    // Search, Filter, Sort
    const searchInput = document.getElementById('workshop-search');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        ui.searchQuery = e.target.value;
        renderBrowseView();
      });
    }

    document.querySelectorAll('.filter-chip').forEach(chip => {
      chip.addEventListener('click', () => {
        ui.availabilityFilter = chip.dataset.filter;
        document.querySelectorAll('.filter-chip').forEach(c => c.classList.toggle('is-active', c === chip));
        renderBrowseView();
      });
    });

    const sortSel = document.getElementById('workshop-sort');
    if (sortSel) {
      sortSel.addEventListener('change', (e) => {
        ui.sortBy = e.target.value;
        renderBrowseView();
      });
    }

    // Passes Scanner toggle
    const passesScannerBtn = document.getElementById('passes-open-scanner-btn');
    if (passesScannerBtn) {
      passesScannerBtn.addEventListener('click', () => {
        ui.passesScannerOpen = !ui.passesScannerOpen;
        if (!ui.passesScannerOpen) stopCamera();
        renderPassesView();
      });
    }

    // Organizer Auth Form
    const authForm = document.getElementById('organizer-auth-form');
    if (authForm) {
      authForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const errEl = document.getElementById('org-auth-error');
        errEl.hidden = true;
        const res = store.authorizeOrganizer({
          name: document.getElementById('org-name-input').value,
          email: document.getElementById('org-email-input').value,
          passcode: document.getElementById('org-passcode-input').value
        });
        if (!res.ok) {
          errEl.hidden = false;
          errEl.textContent = res.error;
          return;
        }
        showToast(`Welcome, ${res.organizer.name}! Organizer portal unlocked.`, 'success');
        renderAll();
      });
    }

    const fillDemoBtn = document.getElementById('fill-demo-org-btn');
    if (fillDemoBtn) {
      fillDemoBtn.addEventListener('click', () => {
        document.getElementById('org-name-input').value = 'Elena Vance';
        document.getElementById('org-email-input').value = 'elena.vance@openseat.org';
        document.getElementById('org-passcode-input').value = store.ORGANIZER_PASSCODE;
        const res = store.authorizeOrganizer({
          name: 'Elena Vance',
          email: 'elena.vance@openseat.org',
          passcode: store.ORGANIZER_PASSCODE
        });
        if (res.ok) {
          showToast('Demo organizer authorized.', 'success');
          renderAll();
        }
      });
    }

    const orgSignoutBtn = document.getElementById('org-signout-btn');
    if (orgSignoutBtn) {
      orgSignoutBtn.addEventListener('click', () => {
        store.signOutOrganizer();
        stopCamera();
        ui.activeScannerResult = null;
        ui.activeScannerError = null;
        showToast('Organizer access locked.', 'info');
        renderAll();
      });
    }

    const resetDemoBtn = document.getElementById('reset-demo-btn');
    if (resetDemoBtn) {
      resetDemoBtn.addEventListener('click', () => {
        if (!window.confirm('Reset all workshops and reservations back to initial sample data?')) return;
        store.resetDemoData();
        ui.activeScannerResult = null;
        ui.activeScannerError = null;
        showToast('Sample workshops restored.', 'info');
        renderAll();
      });
    }

    // Organizer Subtabs
    document.querySelectorAll('.subnav-tab').forEach(tab => {
      tab.addEventListener('click', () => setActiveOrgTab(tab.dataset.orgTab));
    });

    // Create / Update Workshop Form
    const wf = document.getElementById('workshop-form');
    if (wf) {
      // Set sensible default date (7 days from today)
      const defDate = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
      const dateInput = document.getElementById('wf-date');
      if (dateInput && !dateInput.value) dateInput.value = defDate;

      wf.addEventListener('submit', (e) => {
        e.preventDefault();
        clearWorkshopFormErrors();

        const editId = document.getElementById('wf-id').value;
        const payload = {
          title: document.getElementById('wf-title').value,
          tutorName: document.getElementById('wf-tutor').value,
          category: document.getElementById('wf-category').value,
          date: document.getElementById('wf-date').value,
          startTime: document.getElementById('wf-time').value,
          location: document.getElementById('wf-location').value,
          capacity: document.getElementById('wf-capacity').value,
          description: document.getElementById('wf-description').value
        };

        const res = editId
          ? store.updateWorkshop(editId, payload)
          : store.createWorkshop(payload);

        const alertBox = document.getElementById('wf-form-alert');
        if (!res.ok) {
          if (res.fieldErrors) {
            Object.entries(res.fieldErrors).forEach(([k, msg]) => {
              const el = document.getElementById(`wf-err-${k}`);
              if (el) el.textContent = msg;
            });
          }
          alertBox.hidden = false;
          alertBox.className = 'alert alert-error';
          alertBox.textContent = res.error;
          return;
        }

        const successMsg = editId
          ? `Updated "${res.workshop.title}".`
          : `Published "${res.workshop.title}" (${res.workshop.capacity} seats capacity, 0 booked).`;

        resetWorkshopForm();
        alertBox.hidden = false;
        alertBox.className = 'alert alert-success';
        alertBox.textContent = successMsg;
        showToast(successMsg, 'success');
        renderAll();
      });
    }

    const cancelEditBtn = document.getElementById('cancel-edit-workshop-btn');
    if (cancelEditBtn) {
      cancelEditBtn.addEventListener('click', resetWorkshopForm);
    }

    // Roster Controls
    const rosterSelect = document.getElementById('roster-workshop-select');
    if (rosterSelect) {
      rosterSelect.addEventListener('change', (e) => {
        ui.rosterWorkshopId = e.target.value;
        renderOrganizerSection();
      });
    }
    const rosterSearch = document.getElementById('roster-search');
    if (rosterSearch) {
      rosterSearch.addEventListener('input', (e) => {
        ui.rosterSearch = e.target.value;
        renderOrganizerSection();
      });
    }
    const rosterStatus = document.getElementById('roster-status-filter');
    if (rosterStatus) {
      rosterStatus.addEventListener('change', (e) => {
        ui.rosterStatus = e.target.value;
        renderOrganizerSection();
      });
    }

    // Modal closing (buttons, backdrop click, Escape key)
    document.addEventListener('click', (e) => {
      const closeTarget = e.target.closest('[data-close-modal]');
      if (closeTarget) {
        closeModal(closeTarget.dataset.closeModal);
        return;
      }
      if (e.target.classList.contains('modal-backdrop')) {
        closeModal(e.target.id);
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!document.getElementById('booking-modal').hidden) closeModal('booking-modal');
        if (!document.getElementById('pass-modal').hidden) closeModal('pass-modal');
      }
    });

    renderAll();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
