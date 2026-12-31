// src/lib/availabilitySnapshot.ts
var record = (value) => !!value && typeof value === "object" && !Array.isArray(value);
var finite = (value) => typeof value === "number" && Number.isFinite(value);
var strings = (value) => Array.isArray(value) && value.every((x) => typeof x === "string" && x.length > 0);
var validParty = (n) => finite(n) && Number.isInteger(n) && n > 0;
var timestamp = (value) => typeof value === "string" && Number.isFinite(Date.parse(value));
var unverifiedAvailability = "Availability could not be verified. Retry before offering times or booking.";
function isCompleteCapacitySnapshot(value, day) {
  if (!record(value) || value.day !== day || typeof value.configured !== "boolean" || !finite(value.now) || !finite(value.open) || !finite(value.close) || value.close <= value.open || typeof value.fingerprint !== "string" || !value.fingerprint.trim() || !record(value.config)) return false;
  const c = value.config;
  if (typeof c.closed !== "boolean" || !finite(c.duration) || c.duration <= 0 || !finite(c.buffer) || c.buffer < 0 || !Array.isArray(c.joinGroups) || !c.joinGroups.every(strings) || !strings(c.blockedTables)) return false;
  return Array.isArray(value.tables) && value.tables.every((t) => record(t) && typeof t.id === "string" && typeof t.name === "string" && validParty(t.seats) && typeof t.room === "string" && typeof t.roomName === "string") && Array.isArray(value.bookings) && value.bookings.every((b) => record(b) && typeof b.id === "string" && typeof b.name === "string" && validParty(b.party) && (b.start === null || finite(b.start)) && (b.end === null || finite(b.end)) && (!finite(b.start) || !finite(b.end) || b.end > b.start) && strings(b.tableIds) && typeof b.room === "string") && Array.isArray(value.blocks) && value.blocks.every((b) => record(b) && typeof b.id === "string" && ["day", "room", "section", "table"].includes(String(b.scope)) && typeof b.reason === "string" && timestamp(b.starts_at) && timestamp(b.ends_at) && Date.parse(String(b.ends_at)) > Date.parse(String(b.starts_at)) && strings(b.tableIds)) && Array.isArray(value.slots) && value.slots.every((s) => record(s) && finite(s.value) && typeof s.label === "string");
}

// src/lib/inquiryReservationFields.ts
function inquiryDetails(value) {
  let details = value;
  if (typeof details === "string") {
    try {
      details = JSON.parse(details);
    } catch {
      return { Details: details };
    }
  }
  if (!details || typeof details !== "object" || Array.isArray(details)) return {};
  return Object.fromEntries(Object.entries(details).filter(([key]) => key !== "reservationTextChoice"));
}
function inquiryReservationFields(inquiry) {
  const details = inquiryDetails(inquiry.details);
  const candidates = (keys) => keys.map((key) => String(details[key] ?? "").trim());
  const first = (keys) => candidates(keys).find(Boolean) ?? "";
  const time = candidates(["First time", "eventTime", "time", "firstTime", "preferred_time", "preferredTime", "reservation_time"]).map(inquiryClock).find(Boolean) ?? "";
  const date = [inquiry.date, ...candidates(["eventDate", "event_date", "preferred_date", "reservation_date"])].find((value) => /^\d{4}-\d{2}-\d{2}$/.test(value ?? "")) ?? "";
  const party = [inquiry.guests, ...candidates(["guests", "party_size", "partySize"])].map(Number).find((value) => Number.isInteger(value) && value >= 1 && value <= 500);
  return {
    name: inquiry.name?.trim() || first(["name", "guest_name", "guestName"]),
    phone: inquiry.phone?.trim() || first(["phone", "guest_phone", "guestPhone"]),
    email: inquiry.email?.trim() || first(["email", "guest_email", "guestEmail"]),
    date,
    time,
    size: party ? String(party) : ""
  };
}
function inquiryClock(value) {
  const match = /^(\d{1,2})(?::([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?)?\s*(a\.?m\.?|p\.?m\.?)?$/i.exec(String(value ?? "").trim());
  if (!match) return "";
  const [, h, minute, period] = match;
  const hour = Number(h);
  if (period ? hour < 1 || hour > 12 : !minute || hour > 23) return "";
  return String(period ? hour % 12 + (period.toLowerCase().startsWith("p") ? 12 : 0) : hour).padStart(2, "0") + ":" + (minute ?? "00");
}

// src/lib/time12.ts
var clockPattern = /^([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?$/;
function time12(value) {
  if (!value) return "Time not set";
  const match = clockPattern.exec(value.trim());
  if (!match) return value;
  const hour = Number(match[1]);
  return `${hour % 12 || 12}:${match[2]} ${hour >= 12 ? "PM" : "AM"}`;
}

// src/lib/inquiryDisplay.ts
function normalizeInquiryStatus(value) {
  const labels = { new: "New", ready_for_review: "Ready for review", awaiting_guest: "Awaiting guest", contacted: "Contacted", booked: "Booked", confirmed: "Confirmed", closed: "Closed" };
  return labels[value?.trim().toLowerCase().replace(/[ -]+/g, "_")] ?? value ?? "New";
}
function inquiryDetailValue(key, value) {
  const text = String(value ?? "");
  return text && /time/i.test(key) ? time12(text) : text;
}

// src/lib/inquiryTags.ts
function inquiryReservationNotes(notes, details) {
  const skip = /* @__PURE__ */ new Set(["name", "email", "phone", "eventDate", "event_date", "time", "First time", "Second time", "Third time", "preferred_time", "category", "Email delivery", "Guest follow-up"]);
  return [notes.trim(), ...Object.entries(details).filter(([k, v]) => !skip.has(k) && v != null && String(v).trim()).map(([k, v]) => k.replace(/_/g, " ") + ": " + (typeof v === "object" ? JSON.stringify(v) : inquiryDetailValue(k, v)))].filter(Boolean).join("\n");
}

// src/lib/reservationSeating.ts
function inquirySeatingPreference(details) {
  const note = String(details["Guest notes"] ?? "").match(/^Seating preference: (.+)$/im)?.[1];
  const value = String(details.seatingPreference ?? details.seating_preference ?? details.seating ?? note ?? "").toLowerCase().trim();
  if (value.includes("courtyard") || value.includes("outdoor") || value === "outside") return "courtyard";
  if (value === "bar" || value === "bar seating") return "bar";
  return "indoor";
}
var highTop = (table) => /^H[1-8]$/i.test((table.name ?? "").trim());
var diningTable = (table) => /^T[1-6]$/i.test((table.name ?? "").trim());
var greatRoom = (table) => /great\s*room/i.test(table.roomName);
var courtyard = (table) => /courtyard|outdoor|patio/i.test(table.roomName);
var brutDiningTable = (table) => /^brut\s+bar$/i.test(table.roomName.trim()) && /^L(?:[5-9]|1[0-3])$/i.test(table.name.trim());
var bar = (table) => !highTop(table) && !brutDiningTable(table) && /\bbar\b/i.test(table.roomName + " " + table.name);
function seatingArea(tables) {
  if (!tables.length) return "";
  if (tables.every(courtyard)) return "outdoor seating in the Courtyard";
  if (tables.every(bar)) return "bar seating";
  if (tables.every(highTop)) return "the indoor high-top";
  if (tables.every(greatRoom)) return "the Great Room";
  if (tables.every(brutDiningTable)) return "indoor dining in the Brut Bar";
  return "indoor dining";
}
function reservationSeatingRank(tables, party, preference) {
  if (!tables.length || tables.some((table) => table.room !== tables[0].room)) return Infinity;
  if (tables.some(greatRoom) && (party < 5 || party > 7)) return Infinity;
  if (tables.some(highTop) && party > 10) return Infinity;
  if (preference === "bar") return tables.every(bar) ? 0 : Infinity;
  if (tables.some(bar)) return Infinity;
  if (preference === "courtyard") return tables.every(courtyard) ? 0 : Infinity;
  if (tables.some(courtyard)) return tables.every(courtyard) ? 10 : Infinity;
  if (party >= 5 && party <= 7 && tables.every(greatRoom)) return 0;
  if (party >= 8 && party <= 10 && tables.every(highTop)) return 0;
  if (party <= 4) {
    if (party === 4 && tables.length === 2 && tables.every((t) => t.seats === 2 && diningTable(t))) return 0;
    if (tables.every((t) => t.seats === 2 && diningTable(t))) return 1;
    if (tables.every((t) => t.seats === 2)) return 2;
    if (tables.every(diningTable)) return 3;
  }
  return tables.every(highTop) ? 5 : 4;
}

// src/lib/reservationCapacity.ts
var overlaps = (a, b, buffer) => a.start < b.end + buffer && b.start < a.end + buffer;
function planCapacity(data, candidate, maxNodes = 4e4, reassignFuture = false) {
  const fail = (reason, exhausted2 = false) => ({ ok: false, assignments: {}, reason, exhausted: exhausted2 });
  const rows = [...data.bookings, ...candidate ? [candidate] : []], tables = data.tables.filter((t) => !data.config.blockedTables.includes(t.id)), byId = new Map(tables.map((t) => [t.id, t]));
  if (!tables.length) return fail("No usable tables are configured.");
  if (rows.length > 150) return fail("More than 150 overlapping-day records need review before automatic planning.");
  const options = /* @__PURE__ */ new Map();
  for (const row of rows) {
    if (!Number.isInteger(row.party) || row.party < 1 || row.start == null || row.end == null || row.end <= row.start) return fail(`${row.name}: add a valid party size and time before finding availability.`);
    const fits = (ids) => ids.length > 0 && new Set(ids).size === ids.length && ids.every((id) => byId.has(id)) && ids.reduce((sum, id) => sum + byId.get(id).seats, 0) >= row.party && (!row.room || ids.every((id) => {
      const t = byId.get(id);
      return t.room === row.room || t.roomName.toLowerCase() === row.room.toLowerCase();
    }));
    const blocked = (ids) => data.blocks?.some((b) => row.start < Date.parse(b.ends_at) / 6e4 && Date.parse(b.starts_at) / 6e4 < row.end + data.config.buffer && (b.scope === "day" || ids.some((id) => b.tableIds.includes(id))));
    const flexible = reassignFuture && !row.live && !row.locked && row.start >= data.now && row.id !== candidate?.id;
    const sets = row.tableIds.length && !flexible ? [row.tableIds] : [...row.tableIds.length ? [row.tableIds] : [], ...tables.map((t) => [t.id]), ...data.config.joinGroups];
    const same = (a, b) => a.length === b.length && a.every((id) => b.includes(id));
    const rank = (ids) => row.seating ? reservationSeatingRank(ids.map((id) => byId.get(id)), row.party, row.seating) : 0;
    const choices = sets.filter((ids) => fits(ids) && !blocked(ids) && Number.isFinite(rank(ids))).sort((a, b) => rank(a) - rank(b) || Number(!same(a, row.tableIds)) - Number(!same(b, row.tableIds)) || a.reduce((n, id) => n + byId.get(id).seats, 0) - b.reduce((n, id) => n + byId.get(id).seats, 0) || a.length - b.length);
    if (!choices.length) return fail(`${row.name}: no table or approved joined-table group fits this party and room.`);
    options.set(row.id, choices);
  }
  rows.sort((a, b) => Number(!!b.seating) - Number(!!a.seating) || Number(!!b.tableIds.length) - Number(!!a.tableIds.length) || options.get(a.id).length - options.get(b.id).length || b.party - a.party || a.start - b.start);
  const assignments = {};
  let nodes = 0, exhausted = false;
  function search(index) {
    if (++nodes > maxNodes) {
      exhausted = true;
      return false;
    }
    if (index === rows.length) return true;
    const row = rows[index];
    for (const ids of options.get(row.id)) {
      if (rows.slice(0, index).some((other) => overlaps(row, other, data.config.buffer) && assignments[other.id]?.some((id) => ids.includes(id)))) continue;
      assignments[row.id] = ids;
      if (search(index + 1)) return true;
      delete assignments[row.id];
      if (exhausted) return false;
    }
    return false;
  }
  return search(0) ? { ok: true, assignments, reason: "A table plan fits all loaded bookings.", exhausted: false } : fail(exhausted ? "Search limit reached. Availability is unverified; review table assignments." : "No table plan fits these overlapping parties. Try a different time, room or duration.", exhausted);
}

// src/lib/reservationPlanning.ts
function arrivalIsBlocked(data, candidate) {
  return !!data.blocks?.some((block) => block.scope === "day" && candidate.start != null && candidate.end != null && candidate.start < Date.parse(block.ends_at) / 6e4 && Date.parse(block.starts_at) / 6e4 < candidate.end + data.config.buffer);
}
function reservationConflicts(data, candidate) {
  const shared = (a, b) => a.some((id) => b.includes(id));
  const overlap = (a, b) => a.start != null && a.end != null && b.start != null && b.end != null && a.start < b.end + data.config.buffer && b.start < a.end + data.config.buffer;
  return data.bookings.filter((row) => row.id !== candidate.id && overlap(row, candidate)).map((row) => ({
    ...row,
    detail: shared(row.tableIds, candidate.tableIds) ? "Uses a selected table during this arrival and reset window" : row.live ? "Seated party occupying tables" : row.tableIds.length ? "Overlapping reservation with assigned tables" : "Overlapping reservation awaiting tables",
    direct: shared(row.tableIds, candidate.tableIds)
  })).sort((a, b) => Number(b.direct) - Number(a.direct) || (a.start ?? 0) - (b.start ?? 0));
}

// src/lib/availabilityRead.ts
var isTransientAvailabilityError = (error) => {
  const e = error;
  return [408, 429, 502, 503, 504, 520].includes(e?.status ?? 0) || /AbortError|TimeoutError|timed? ?out|signal.*abort|aborted|failed to fetch|network.?error|fetch failed|connection reset|statement timeout|canceling statement|57014/i.test([e?.name, e?.message, e?.code, String(error)].join(" "));
};
async function readAvailability(read, parent, timeoutMs = 12e3, delayMs = 350) {
  for (let attempt = 0; attempt < 2; attempt++) {
    parent?.throwIfAborted();
    const controller = new AbortController();
    const abort = () => controller.abort(parent?.reason);
    parent?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(() => controller.abort(new DOMException("Availability request timed out", "TimeoutError")), timeoutMs);
    let onAbort = () => {
    };
    try {
      const canceled = new Promise((_, reject) => {
        onAbort = () => reject(controller.signal.reason);
        controller.signal.addEventListener("abort", onAbort, { once: true });
      });
      const response = await Promise.race([Promise.resolve(read(controller.signal)), canceled]);
      controller.signal.throwIfAborted();
      if (response.error) {
        const original = response.error;
        throw Object.assign(new Error(String(original.message ?? response.error)), { name: original.name ?? "Error", code: original.code, status: response.status });
      }
      return response.data;
    } catch (error) {
      parent?.throwIfAborted();
      if (attempt === 1 || !isTransientAvailabilityError(error)) throw error;
    } finally {
      clearTimeout(timer);
      parent?.removeEventListener("abort", abort);
      controller.signal.removeEventListener("abort", onAbort);
    }
    await new Promise((resolve, reject) => {
      const abort2 = () => {
        clearTimeout(timer2);
        parent?.removeEventListener("abort", abort2);
        reject(parent?.reason);
      };
      const timer2 = setTimeout(() => {
        parent?.removeEventListener("abort", abort2);
        resolve();
      }, delayMs);
      if (parent?.aborted) abort2();
      else parent?.addEventListener("abort", abort2, { once: true });
    });
  }
  throw Error("Availability could not be verified.");
}

// src/lib/reservationAgent.ts
var clock = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Chicago", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
var today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" });
var regular = /^(reservation|restaurant reservation|traditional|traditional table seating|table|table seating|table_seating|standard)$/i;
var normalNote = /^(none|n\/a|na|no|no requests?|no special requests?|nothing|regular reservation|dinner|brunch|lunch|drinks|birthday|anniversary|celebration|just dinner|just brunch|just lunch)[.!]?$/i;
var nonstandard = /\b(private|buyout|catering|mobile|gallons?|deposit|contract|package|pricing|minimum|large party|special arrangement|wheelchair|allerg\w*|high chair|cake|decor\w*|surprise)\b/i;
var agentKey = (row) => row.source + ":" + row.id;
function agentPreflight(row, now = /* @__PURE__ */ new Date()) {
  const status = normalizeInquiryStatus(row.status);
  if (!["New", "Ready for review"].includes(status)) return { kind: "skip", reason: "Already being handled or closed." };
  const details = inquiryDetails(row.details), fields = inquiryReservationFields(row);
  const kind = String(details.Type ?? details.category ?? "").trim();
  if (!regular.test(kind)) return { kind: "staff", reason: "Not an identified traditional reservation." };
  if (Number(fields.size) > 15) return { kind: "staff", reason: "Private-event follow-up: more than 15 guests." };
  if (!fields.name || !fields.phone || !/^[+0-9().\s-]+$/.test(fields.phone) || fields.phone.replace(/\D/g, "").length < 7 || !fields.date || !fields.time || !fields.size) return { kind: "staff", reason: "Missing or invalid guest details, party size, date or first arrival time." };
  if (fields.date < today.format(now) || !Number.isFinite(Date.parse(fields.date + "T12:00:00Z")) || (/* @__PURE__ */ new Date(fields.date + "T12:00:00Z")).toISOString().slice(0, 10) !== fields.date) return { kind: "staff", reason: "Requested date is past or invalid." };
  if (fields.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email)) return { kind: "staff", reason: "Guest email needs correction." };
  if (String(details.Package ?? "").trim() || String(details["Guest follow-up"] ?? "").trim()) return { kind: "staff", reason: "Package or existing guest follow-up needs review." };
  const guestNotes = String(details["Guest notes"] ?? "").replace(/^Seating preference: [^\n]+\n?/im, "").trim();
  const special = [row.notes, guestNotes, details.expectations, details.dietary, details.location, details.fulfillment, details.Details].map((x) => String(x ?? "").trim()).filter(Boolean);
  if (special.some((x) => !normalNote.test(x)) || nonstandard.test(String(details.occasion ?? ""))) return { kind: "staff", reason: "Special requests, event details or internal notes require staff review." };
  const notes = inquiryReservationNotes(row.notes ?? "", details);
  if (notes.length > 4700) return { kind: "staff", reason: "Long inquiry notes need staff review." };
  return { fields, notes: ["Reservation agent \xB7 automated capacity review \xB7 guest confirmation pending", notes].filter(Boolean).join("\n") };
}
function reviewReservationAgent(data, row, now = /* @__PURE__ */ new Date()) {
  const pre = agentPreflight(row, now);
  if ("kind" in pre) return pre;
  const { fields, notes } = pre;
  if (!isCompleteCapacitySnapshot(data, fields.date)) return { kind: "staff", reason: unverifiedAvailability };
  if (!data.configured || data.config.closed) return { kind: "staff", reason: "No verified open service settings for the requested day." };
  const start = data.slots.find((s) => clock.format(new Date(s.value * 6e4)) === fields.time)?.value;
  const duration = data.config.duration;
  if (start === void 0 || start < data.now || start * 6e4 <= now.getTime() || start + duration + data.config.buffer > data.close) return { kind: "staff", reason: "First requested time is outside the available dining window." };
  const seating = inquirySeatingPreference(row.details);
  const candidate = { id: "candidate", name: fields.name, party: Number(fields.size), start, end: start + duration, room: "", tableIds: [], version: 0, seating };
  if (arrivalIsBlocked(data, candidate)) return { kind: "staff", reason: "Requested time overlaps a booking block." };
  if (data.bookings.some((b) => b.start === null || b.end === null)) return { kind: "staff", reason: "Existing bookings have incomplete times." };
  const conflicts = reservationConflicts(data, candidate);
  if (conflicts.some((b) => !b.tableIds.length)) return { kind: "staff", reason: "An overlapping party has not been assigned tables." };
  const plan = planCapacity({ ...data, bookings: conflicts }, candidate, 4e4, false);
  const ids = plan.assignments.candidate ?? [], tables = data.tables.filter((t) => ids.includes(t.id));
  if (!plan.ok || !ids.length || tables.length !== ids.length) return { kind: "staff", reason: plan.exhausted ? "Availability search limit reached." : "No verified tables at the first requested time." };
  const area = seatingArea(tables);
  if (seating === "indoor" && area.includes("Courtyard")) return { kind: "staff", reason: "Indoor seating unavailable; courtyard needs guest approval." };
  return { kind: "ready", reason: "Requested time fits without moving another booking.", fields, tableIds: ids, roomId: tables[0].room, area, duration, fingerprint: data.fingerprint, notes };
}
export {
  agentKey,
  agentPreflight,
  readAvailability,
  reviewReservationAgent
};
