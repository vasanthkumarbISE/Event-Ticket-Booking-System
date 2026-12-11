import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const API = "/api";
const SESSION_KEY = "sangama-session";
const LEGACY_SESSION_KEY = "encore-session";
const categories = ["concert", "conference", "sports", "theatre", "other"];
const posterImages = [
  "/events/heritage-concert.png",
  "/events/ragas-in-conversation.png",
  "/events/classical-vocalist.png",
  "/events/shreya-ghoshal-concert.png"
];
const emptyEvent = {
  code: "",
  name: "",
  venue: "",
  category: "concert",
  startsAt: "",
  ticketPrice: "",
  seatsAvailable: ""
};

async function api(path, { token, ...options } = {}) {
  const response = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers
    }
  });
  if (response.status === 204) return null;
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || "Something went wrong. Please try again.");
  return payload;
}

function formatDate(value, options = {}) {
  return new Intl.DateTimeFormat("en", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    ...options
  }).format(new Date(value));
}

function money(value) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(value);
}

function getStoredSession() {
  try {
    const stored = localStorage.getItem(SESSION_KEY);
    const legacy = stored ? null : localStorage.getItem(LEGACY_SESSION_KEY);
    const serialized = stored || legacy;
    if (!serialized) return null;
    const session = JSON.parse(serialized);
    if (!stored && legacy) {
      localStorage.setItem(SESSION_KEY, legacy);
      localStorage.removeItem(LEGACY_SESSION_KEY);
    }
    return session;
  } catch {
    return null;
  }
}

function App() {
  const [session, setSession] = useState(getStoredSession);
  const [page, setPage] = useState("events");
  const [events, setEvents] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [filters, setFilters] = useState({ name: "", category: "", venue: "", from: "", to: "", minPrice: "", maxPrice: "" });
  const [authMode, setAuthMode] = useState("login");
  const [authValues, setAuthValues] = useState({ name: "", email: "", password: "" });
  const [quantities, setQuantities] = useState({});
  const [eventForm, setEventForm] = useState(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [bookingEventId, setBookingEventId] = useState(null);
  const bookingEventIdRef = useRef(null);

  const token = session?.token;
  const isAdmin = session?.user?.role === "admin";
  const eventCountLabel = useMemo(() => `${events.length} ${events.length === 1 ? "experience" : "experiences"}`, [events.length]);

  const loadEvents = useCallback(async (search = false) => {
    if (!token) return;
    const query = new URLSearchParams();
    Object.entries(filters).forEach(([key, value]) => {
      if (value) query.set(key, value);
    });
    const endpoint = search && query.size ? `/events/search?${query}` : "/events";
    const result = await api(endpoint, { token });
    setEvents(result);
  }, [filters, token]);

  const loadBookings = useCallback(async () => {
    if (!token) return;
    setBookings(await api("/bookings/me", { token }));
  }, [token]);

  useEffect(() => {
    if (!token) return;
    setError("");
    Promise.all([
      api("/events", { token }).then(setEvents),
      api("/bookings/me", { token }).then(setBookings)
    ]).catch((reason) => setError(reason.message));
  }, [token]);

  async function submitAuth(event) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const result = await api(`/auth/${authMode === "register" ? "register" : "login"}`, {
        method: "POST",
        body: JSON.stringify(authValues)
      });
      setSession(result);
      localStorage.setItem(SESSION_KEY, JSON.stringify(result));
      localStorage.removeItem(LEGACY_SESSION_KEY);
      setNotice(`Welcome${result.user.name ? `, ${result.user.name.split(" ")[0]}` : ""}. Your next live experience is waiting.`);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  function signOut() {
    localStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(LEGACY_SESSION_KEY);
    setSession(null);
    setPage("events");
    setEvents([]);
    setBookings([]);
    setNotice("");
  }

  async function book(eventItem) {
    if (bookingEventIdRef.current !== null) return;

    const quantity = Number(quantities[eventItem.id] || 1);
    bookingEventIdRef.current = eventItem.id;
    setBookingEventId(eventItem.id);
    setError("");
    setNotice("");
    try {
      const result = await api(`/events/${eventItem.id}/book`, {
        token,
        method: "POST",
        body: JSON.stringify({ tickets: quantity })
      });
      setBookings((current) => [{
        id: result.id,
        eventId: eventItem.id,
        eventName: eventItem.name,
        venue: eventItem.venue,
        startsAt: eventItem.startsAt,
        tickets: quantity,
        totalPrice: result.totalPrice,
        bookedAt: result.bookedAt,
        status: result.status
      }, ...current]);
      setNotice(`Booking #${result.id} confirmed — ${quantity} ${quantity === 1 ? "ticket" : "tickets"} secured for ${money(result.totalPrice)}. See it in My tickets.`);
      setPage("bookings");
      window.scrollTo({ top: 0, behavior: "smooth" });
      try {
        await Promise.all([loadEvents(), loadBookings()]);
      } catch (reason) {
        setError(`Booking succeeded, but the page could not refresh: ${reason.message}`);
      }
    } catch (reason) {
      setError(reason.message);
    } finally {
      bookingEventIdRef.current = null;
      setBookingEventId(null);
    }
  }

  async function cancelBooking(bookingId) {
    setError("");
    try {
      await api(`/bookings/${bookingId}/cancel`, { token, method: "POST" });
      setNotice("Booking cancelled. Your seats are back on sale.");
      await Promise.all([loadBookings(), loadEvents()]);
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function saveEvent(event) {
    event.preventDefault();
    const form = eventForm;
    const payload = {
      ...form.values,
      ticketPrice: Number(form.values.ticketPrice),
      seatsAvailable: Number(form.values.seatsAvailable),
      startsAt: new Date(form.values.startsAt).toISOString()
    };
    setError("");
    try {
      if (form.id) {
        await api(`/events/${form.id}`, { token, method: "PUT", body: JSON.stringify(payload) });
        setNotice("Event details updated.");
      } else {
        await api("/events", { token, method: "POST", body: JSON.stringify(payload) });
        setNotice("Your event is live.");
      }
      setEventForm(null);
      await loadEvents();
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function deleteEvent(eventItem) {
    if (!window.confirm(`Delete "${eventItem.name}"? Events with existing bookings cannot be removed.`)) return;
    try {
      await api(`/events/${eventItem.id}`, { token, method: "DELETE" });
      setNotice("Event removed.");
      await loadEvents();
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function addSeats(eventItem) {
    const seats = Number(window.prompt(`How many seats should be added to ${eventItem.name}?`));
    if (!Number.isInteger(seats) || seats < 1) return;
    try {
      await api(`/events/${eventItem.id}/add-seats`, { token, method: "POST", body: JSON.stringify({ seats }) });
      setNotice(`${seats} seats added.`);
      await loadEvents();
    } catch (reason) {
      setError(reason.message);
    }
  }

  if (!token) {
    return (
      <main className="auth-page min-h-screen">
        <div className="auth-showcase">
          <a className="brand brand-light" href="#"><span className="brand-mark">s</span> sangama</a>
          <div className="showcase-copy">
            <div className="eyebrow eyebrow-light"><span className="eyebrow-dot" /> LIVE A LITTLE</div>
            <h1>Make room<br />for <em>memories.</em></h1>
            <p>Let the music become your favorite story. Discover live performances, inspiring artists, and places that bring us together.</p>
            <div className="showcase-proof"><div className="avatar-stack"><span>J</span><span>M</span><span>A</span><span>+</span></div><span>Good memories are better together</span></div>
          </div>
          <div className="showcase-footer"><span>01 — FIND YOUR THING</span><span>02 — BRING YOUR PEOPLE</span><span>03 — MAKE MEMORIES TOGETHER</span></div>
          <div className="showcase-orb orb-one" /><div className="showcase-orb orb-two" />
        </div>
        <section className="auth-panel">
          <form className="auth-card" onSubmit={submitAuth}>
            <div className="eyebrow"><span className="eyebrow-dot" /> {authMode === "login" ? "WELCOME BACK" : "A GOOD PLACE TO START"}</div>
            <h2>{authMode === "login" ? "Pick up where\nthe fun starts." : "Your people are\nwaiting."}</h2>
            <p className="form-intro">{authMode === "login" ? "Sign in to discover what's happening near you." : "Create an account and find your next favorite thing."}</p>
            {authMode === "register" && <label>Your name<input value={authValues.name} onChange={(e) => setAuthValues({ ...authValues, name: e.target.value })} autoComplete="name" required placeholder="Alex Morgan" /></label>}
            <label>Email address<input type="email" value={authValues.email} onChange={(e) => setAuthValues({ ...authValues, email: e.target.value })} autoComplete="email" required placeholder="you@example.com" /></label>
            <label>Password<input type="password" value={authValues.password} onChange={(e) => setAuthValues({ ...authValues, password: e.target.value })} autoComplete={authMode === "login" ? "current-password" : "new-password"} minLength={8} required placeholder="At least 8 characters" /></label>
            {error && <div className="alert alert-error" role="alert">{error}</div>}
            <button className="button button-primary button-wide" disabled={busy}>{busy ? "One moment..." : authMode === "login" ? "Sign in to Sangama" : "Create your account"} <span>↗</span></button>
            <p className="auth-switch">{authMode === "login" ? "New around here?" : "Already have an account?"} <button type="button" onClick={() => { setError(""); setAuthMode(authMode === "login" ? "register" : "login"); }}> {authMode === "login" ? "Create an account" : "Sign in"}</button></p>
            <div className="trust-line"><span>◈</span> Your seat is yours. Your data stays yours.</div>
          </form>
        </section>
      </main>
    );
  }

  return (
    <div className="app-shell min-h-screen">
      <header className="topbar">
        <a className="brand" href="#" onClick={() => setPage("events")}><span className="brand-mark">s</span> sangama</a>
        <nav className="main-nav" aria-label="Main navigation">
          <button className={page === "events" ? "nav-link active" : "nav-link"} onClick={() => setPage("events")}>Discover</button>
          <button className={page === "bookings" ? "nav-link active" : "nav-link"} onClick={() => setPage("bookings")}>My tickets <span className="nav-count">{bookings.filter((item) => item.status === "confirmed").length}</span></button>
        </nav>
        <div className="user-area"><span className="user-greeting">Hey, {session.user.name.split(" ")[0]}</span><span className="user-avatar">{session.user.name.slice(0, 1).toUpperCase()}</span><button className="quiet-button" onClick={signOut}>Sign out</button></div>
      </header>

      <main className="content-wrap">
        {notice && <div className="notice" role="status"><span>✦</span> {notice}<button onClick={() => setNotice("")} aria-label="Dismiss notification">×</button></div>}
        {error && <div className="alert alert-error page-alert" role="alert">{error}<button onClick={() => setError("")} aria-label="Dismiss error">×</button></div>}

        {page === "events" ? <>
          <section className="welcome-hero" aria-label="Indian classical music events">
            <img className="welcome-hero-image" src="/indian-classical-hero.png" alt="Indian classical musicians performing beneath the title The Ultimate Guide to Indian Classical Music" />
            <p className="hero-music-note"><span aria-hidden="true">♫</span> Let every raga tell its story.</p>
          </section>

          <section className="discover-section">
            <div className="section-heading">
              <div><div className="eyebrow"><span className="eyebrow-dot" /> THE GOOD STUFF</div><h2>Find your next <em>favorite.</em></h2></div>
              <span className="result-count">{eventCountLabel}</span>
            </div>
            <form className="filter-bar" onSubmit={(e) => { e.preventDefault(); loadEvents(true).catch((reason) => setError(reason.message)); }}>
              <label className="filter-search"><span>⌕</span><input aria-label="Search events" placeholder="Artist or event name" value={filters.name} onChange={(e) => setFilters({ ...filters, name: e.target.value })} /></label>
              <select aria-label="Category" value={filters.category} onChange={(e) => setFilters({ ...filters, category: e.target.value })}><option value="">All kinds</option>{categories.map((category) => <option key={category} value={category}>{category[0].toUpperCase() + category.slice(1)}</option>)}</select>
              <input aria-label="Venue" placeholder="Venue" value={filters.venue} onChange={(e) => setFilters({ ...filters, venue: e.target.value })} />
              <label className="filter-date"><span>From date</span><input aria-label="From date" type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} /></label>
              <label className="filter-date"><span>To date</span><input aria-label="To date" type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} /></label>
              <input aria-label="Minimum price" title="Minimum price" type="number" min="0" placeholder="Min ₹" value={filters.minPrice} onChange={(e) => setFilters({ ...filters, minPrice: e.target.value })} />
              <input aria-label="Maximum price" title="Maximum price" type="number" min="0" placeholder="Max ₹" value={filters.maxPrice} onChange={(e) => setFilters({ ...filters, maxPrice: e.target.value })} />
              <button className="button button-dark" type="submit">Find events <span>↗</span></button>
            </form>
            <div className="events-toolbar"><p>Showing what’s coming up</p>{isAdmin && <button className="button button-primary" onClick={() => setEventForm({ values: emptyEvent })}><span>＋</span> Create event</button>}</div>
            {events.length ? <div className="event-grid">{events.map((item, index) => {
              const date = new Date(item.startsAt);
              const started = date <= new Date();
              const soldOut = item.seatsAvailable === 0;
              return <article className={`event-card event-tone-${index % 4}`} key={item.id}>
                <div className="event-art" style={{ backgroundImage: `linear-gradient(180deg, rgba(7, 9, 25, .08) 8%, rgba(7, 9, 25, .22) 35%, rgba(7, 9, 25, .92) 100%), url("${posterImages[index % posterImages.length]}")` }}>
                  <div className="poster-topline"><span className="event-category">{item.category}</span><span className="event-serial">NO. {String(item.id).padStart(2, "0")}</span></div>
                  <div className="poster-copy"><h3>{item.name}</h3><span className="poster-capacity">{soldOut ? "SOLD OUT" : `${item.seatsAvailable} seats available`}</span></div>
                </div>
                <div className="event-info">
                  <div className="event-title-row"><span className="event-venue">⌖ &nbsp;{item.venue}</span><span className="event-price">{money(item.ticketPrice)}<small> / ticket</small></span></div>
                  <div className="event-meta"><span>{formatDate(item.startsAt, { weekday: "short", day: "numeric", month: "short" })} · {date.toLocaleTimeString("en", { hour: "numeric", minute: "2-digit" })}</span></div>
                  <div className="event-actions">
                    {!soldOut && <>
                      <label className="ticket-quantity"><span>Tickets</span><select aria-label={`Tickets for ${item.name}`} value={quantities[item.id] || 1} disabled={started || bookingEventId !== null} onChange={(e) => setQuantities({ ...quantities, [item.id]: Number(e.target.value) })}>{Array.from({ length: Math.min(item.seatsAvailable, 8) }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}</select></label>
                      <span className="availability">{item.seatsAvailable} left</span>
                    </>}
                    <button className="button button-book" disabled={soldOut || started || bookingEventId !== null} onClick={() => book(item)}>
                      {soldOut ? "Sold out" : started ? "Started" : bookingEventId === item.id ? "Booking..." : "Buy ticket"} <span>↗</span>
                    </button>
                    {isAdmin && <div className="admin-actions"><button title="Edit event" onClick={() => setEventForm({ id: item.id, values: { ...item, startsAt: item.startsAt.slice(0, 16) } })}>Edit</button><button title="Add seats" onClick={() => addSeats(item)}>+ seats</button><button title="Delete event" onClick={() => deleteEvent(item)}>Delete</button></div>}
                  </div>
                </div>
              </article>;
            })}</div> : <div className="empty-state"><div className="empty-mark">✳</div><h3>No plans on the calendar. Yet.</h3><p>Try a different search or check back soon — your next favorite is out there.</p>{isAdmin && <button className="button button-primary" onClick={() => setEventForm({ values: emptyEvent })}>Create the first event <span>↗</span></button>}</div>}
          </section>
          <footer className="site-footer"><a className="brand" href="#"><span className="brand-mark">s</span> sangama</a><span>THE BEST STORIES START WITH A LIVE PERFORMANCE.</span><span>© 2026 SANGAMA</span></footer>
        </> : <section className="bookings-page">
          <div className="eyebrow"><span className="eyebrow-dot" /> YOUR GOOD PLANS</div><div className="section-heading"><div><h1>Your tickets. Your <em>moments.</em></h1><p className="section-subtitle">Everything you’ve booked, all in one place.</p></div><button className="button button-dark" onClick={() => setPage("events")}>Discover more events <span>↗</span></button></div>
          {bookings.length ? <div className="booking-list">{bookings.map((item) => {
            const canCancel = item.status === "confirmed" && new Date(item.startsAt) > new Date();
            return <article className="booking-card" key={item.id}><div className={`booking-mark event-tone-${item.id % 4}`}>✳</div><div className="booking-details"><span className="booking-code">SANGAMA TICKET · #{String(item.id).padStart(5, "0")}</span><h3>{item.eventName}</h3><p>{formatDate(item.startsAt)} · {item.venue}</p><div className="booking-facts"><span>{item.tickets} {item.tickets === 1 ? "ticket" : "tickets"}</span><span>{money(item.totalPrice)}</span><span>Booked {formatDate(item.bookedAt, { month: "short", day: "numeric", year: "numeric" })}</span></div></div><div className="booking-side"><span className={`status-pill status-${item.status}`}>{item.status}</span>{canCancel && <button className="cancel-button" onClick={() => cancelBooking(item.id)}>Cancel booking</button>}</div></article>;
          })}</div> : <div className="empty-state"><div className="empty-mark">↗</div><h3>Your next favorite is still out there.</h3><p>When you find a show worth going to, your tickets will show up here.</p><button className="button button-primary" onClick={() => setPage("events")}>Explore what's on <span>↗</span></button></div>}
        </section>}
      </main>

      {eventForm && <div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setEventForm(null); }}><form className="event-modal" onSubmit={saveEvent}><div className="modal-heading"><div><div className="eyebrow"><span className="eyebrow-dot" /> EVENT MANAGEMENT</div><h2>{eventForm.id ? "Edit the details." : "Put it on the calendar."}</h2></div><button type="button" className="modal-close" onClick={() => setEventForm(null)} aria-label="Close">×</button></div>{[["code", "Event code", "EXAMPLE-001"], ["name", "Event name", "The event everyone talks about"], ["venue", "Venue", "The Grand Hall"]].map(([key, label, placeholder]) => <label key={key}>{label}<input required value={eventForm.values[key] ?? ""} placeholder={placeholder} onChange={(e) => setEventForm({ ...eventForm, values: { ...eventForm.values, [key]: e.target.value } })} /></label>)}<div className="form-two-col"><label>Category<select value={eventForm.values.category} onChange={(e) => setEventForm({ ...eventForm, values: { ...eventForm.values, category: e.target.value } })}>{categories.map((category) => <option key={category} value={category}>{category}</option>)}</select></label><label>Starts at<input type="datetime-local" required value={eventForm.values.startsAt || ""} onChange={(e) => setEventForm({ ...eventForm, values: { ...eventForm.values, startsAt: e.target.value } })} /></label><label>Ticket price<input type="number" min="0" step="0.01" required value={eventForm.values.ticketPrice ?? ""} onChange={(e) => setEventForm({ ...eventForm, values: { ...eventForm.values, ticketPrice: e.target.value } })} /></label><label>Available seats<input type="number" min="0" step="1" required value={eventForm.values.seatsAvailable ?? ""} onChange={(e) => setEventForm({ ...eventForm, values: { ...eventForm.values, seatsAvailable: e.target.value } })} /></label></div><div className="modal-actions"><button type="button" className="button button-soft" onClick={() => setEventForm(null)}>Cancel</button><button className="button button-primary">{eventForm.id ? "Save changes" : "Publish event"} <span>↗</span></button></div></form></div>}
    </div>
  );
}

export default App;
