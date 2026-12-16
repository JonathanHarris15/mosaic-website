/* ============================================================
   mobile-shell-header.js — one standardized mobile header for desktop
   pages rendered inside the mobile shell (?shell=mobile). Matches the
   native shell's M.ui.TopBar exactly (46px row + safe-area, serif title,
   44px lucide chevron-left / menu button) so every mobile page — native
   or shell — reads the same.

   A page opts in by setting, before DOMContentLoaded:
     window.MOBILE_HEADER = {
       title:  "Edit Hymn",                 // required
       back:   "mobile.html#/hymnDirectory",// URL, or "#back" for history.back()
       menu:   true,                        // (alt) show a hamburger → app home
       onBack: true,                        // (alt) fire a "mobile-header:back" event
       backLabel: "Calendar",               // (opt) say where back goes, beside the chevron
       hideSelector: "body > header",       // page header(s) to hide (default)
     };

   One element inside the hidden header may carry [data-mobile-header-nav]. It
   is moved in beside the title rather than out at the right edge — for controls
   that read as part of the title, not as actions on it.
   Load this in <head> right after mobile-shell.js. It no-ops off the shell.

   The header sits sticky at the top of normal flow (no body padding, so it
   coexists with flex-column and 100vh layouts and stays visible on scroll).
   Its measured height is written to the `--msh-height` CSS var so fixed-overlay
   pages (e.g. the hymn manager's full-screen modal) can offset themselves with
   `top: var(--msh-height)`.
   ============================================================ */
(function () {
  "use strict";
  if (!document.documentElement.classList.contains("shell-mobile")) return;

  var CHEVRON = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>';
  var MENU = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="18" y2="18"/></svg>';

  // ── The shell's drawer ──────────────────────────────────────────────────────
  //
  // The app's drawer is a Preact panel inside mobile.html, and a shell page is a
  // separate document — so this is a second rendering of the same chrome. What
  // it is NOT is a second list: which destinations exist, who may see them and
  // where each goes all come from mobile/destinations.js, which is the only
  // thing here that could drift into a lie.
  //
  // A page opts in by loading that file; without it the hamburger has nothing to
  // open, so the header draws a back arrow instead of a control that does
  // nothing.

  var drawer = null;

  // Who is looking, so the gated destinations are gated. Reads `firebase`
  // directly because auth.js keeps `auth` and `db` as consts — deliberately not
  // window properties — and this script has no bootstrap of its own.
  //
  // FAILS CLOSED: until the answer arrives the user is null, and canSee hides
  // every gated entry. Offering the Shepherd Dashboard to somebody who will be
  // refused on arrival is worse than not offering it.
  function whoIsLooking(then) {
    try {
      if (!window.firebase || !firebase.apps || !firebase.apps.length) return then(null);
      firebase.auth().onAuthStateChanged(function (user) {
        if (!user) return then(null);
        firebase.firestore().collection("users").doc(user.uid).get()
          .then(function (doc) {
            var d = (doc.exists && doc.data()) || {};
            var flags = window.AccessCore ? window.AccessCore.pageFlags(d) : null;
            var account = flags ? flags.account : {
              permissionLevel: (window.AccessCore ? AccessCore.permissionLevelOf(d) : "viewer"),
              pastoralAssistant: false,
            };
            var who = {
              // Same fallback chain as the app's own profile loader, so the two
              // drawers cannot end up calling one person two different things.
              name: d.name || d.displayName || user.displayName || (user.email || "").split("@")[0] || "Friend",
              permissionLevel: flags ? flags.currentPermissionLevel : account.permissionLevel,
              pastoralAssistant: flags ? flags.pastoralAssistant : account.pastoralAssistant,
              accountLevelId: account.accountLevelId || null,
              permissions: account.permissions || null,
            };
            // Your Directory Photo for the drawer's avatar. Only when you are a
            // Linked User, and never at the cost of the drawer itself: a refused
            // or slow read draws your initials rather than nothing.
            if (!d.personId) return then(who);
            firebase.firestore().collection("people").doc(d.personId).get()
              .then(function (pd) {
                var p = (pd.exists && pd.data()) || {};
                who.photoUrl = p.photoUrl || null;
                who.photoCrop = p.photoCrop || null;
                then(who);
              })
              .catch(function () { then(who); });
          })
          .catch(function () { then({ name: "Friend", permissionLevel: "viewer" }); });
      });
    } catch (e) { then(null); }
  }

  function symbol(name, size) {
    var el = document.createElement("span");
    el.className = "material-symbols-outlined";
    el.style.cssText = "font-size:" + size + "px;flex-shrink:0;";
    el.textContent = name;
    return el;
  }

  function buildDrawer() {
    var D = window.MosaicDestinations;
    if (!D || drawer) return drawer;

    var root = document.createElement("div");
    root.id = "mobile-shell-drawer";
    root.style.cssText = "position:fixed;inset:0;z-index:1200;visibility:hidden;";

    var scrim = document.createElement("div");
    scrim.style.cssText = "position:absolute;inset:0;background:rgba(14,28,54,0.42);" +
      "opacity:0;transition:opacity 280ms ease;";
    scrim.addEventListener("click", closeDrawer);

    var panel = document.createElement("nav");
    panel.setAttribute("aria-label", "Menu");
    panel.style.cssText = "position:absolute;top:0;bottom:0;left:0;width:296px;max-width:86vw;" +
      "background:var(--surface);border-right:1px solid var(--outline-variant);" +
      "box-shadow:0 18px 48px rgba(14,28,54,.14);display:flex;flex-direction:column;" +
      "transform:translateX(-100%);transition:transform 300ms cubic-bezier(0.22, 1, 0.36, 1);";

    // The same navy head the app's drawer wears, including its safe-area pad.
    var head = document.createElement("div");
    head.style.cssText = "background:var(--primary);color:var(--on-primary);" +
      "padding:calc(env(safe-area-inset-top, 20px) + 10px) 20px 20px;";

    var closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Collapse menu");
    closeBtn.style.cssText = "width:44px;height:44px;margin-left:-14px;display:flex;align-items:center;" +
      "justify-content:center;border:none;background:transparent;color:var(--on-primary);cursor:pointer;border-radius:10px;";
    closeBtn.innerHTML = MENU;
    closeBtn.addEventListener("click", closeDrawer);
    head.appendChild(closeBtn);

    // Avatar, name, role — the drawer's head, and the same three parts the app's
    // drawer shows. The avatar went missing from this one, which is what a
    // second rendering costs if nothing holds the two to the same list.
    // Tapping the head opens your profile — the same as the app's drawer. It
    // only becomes a link once there is a you (draw() sets the href).
    var whoRow = document.createElement("a");
    whoRow.style.cssText = "display:flex;align-items:center;gap:10px;margin-top:6px;" +
      "text-decoration:none;color:inherit;";

    var avatar = document.createElement("span");
    avatar.setAttribute("data-drawer-part", "avatar");
    avatar.style.cssText = "width:36px;height:36px;min-width:0;border-radius:9999px;overflow:hidden;clip-path:circle(50%);" +
      "background:var(--primary-fixed);color:var(--primary);" +
      "display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;" +
      "font-family:var(--font-sans, sans-serif);font-weight:700;font-size:14px;";

    var names = document.createElement("div");
    names.style.cssText = "min-width:0;";
    var who = document.createElement("div");
    who.setAttribute("data-drawer-part", "name");
    who.style.cssText = "font-family:var(--font-sans, sans-serif);font-size:14px;font-weight:600;" +
      "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";
    var role = document.createElement("div");
    role.setAttribute("data-drawer-part", "roleLabel");
    role.style.cssText = "font-family:var(--font-sans, sans-serif);font-size:11px;color:var(--primary-fixed-dim);";

    names.style.flex = "1";
    names.appendChild(who);
    names.appendChild(role);
    var whoChevron = symbol("chevron_right", 18);
    whoChevron.style.cssText += "color:var(--primary-fixed-dim);";
    whoRow.appendChild(avatar);
    whoRow.appendChild(names);
    whoRow.appendChild(whoChevron);
    head.appendChild(whoRow);

    var list = document.createElement("div");
    list.style.cssText = "flex:1;overflow-y:auto;padding:10px 12px;";

    function draw(user) {
      var name = (user && user.name) || "Guest";
      who.textContent = name;
      // Your Directory Photo when you have one, your initials when you do not
      // (ADR-0029) — the same choice the phone app's drawer makes, so the two
      // renderings of this one drawer keep agreeing.
      if (window.PersonPhotoCore && window.PersonPhotoCore.writeDrawerAvatar) {
        window.PersonPhotoCore.writeDrawerAvatar(avatar, {
          name: name,
          initials: D.initials(name),
          photoUrl: user && user.photoUrl,
          photoCrop: user && user.photoCrop,
        });
      } else if (user && user.photoUrl) {
        avatar.textContent = "";
        avatar.style.overflow = "hidden";
        var img = document.createElement("img");
        img.src = user.photoUrl;
        img.alt = "";
        img.style.cssText = "width:100%;height:100%;min-width:0;min-height:0;" +
          (window.PersonPhotoCore ? window.PersonPhotoCore.frameStyle(user.photoCrop) : "object-fit:cover");
        avatar.appendChild(img);
      } else {
        avatar.textContent = D.initials(name);
      }
      role.textContent = user ? D.accountLabel(user) : "Not signed in";
      if (user) {
        whoRow.href = D.routeHref("profile");
        whoRow.setAttribute("aria-label", "Open your profile");
        whoChevron.style.display = "";
      } else {
        whoRow.removeAttribute("href");
        whoRow.removeAttribute("aria-label");
        whoChevron.style.display = "none";
      }
      list.textContent = "";
      D.DESTINATIONS.filter(function (d) { return D.canSee(d, user); }).forEach(function (d) {
        var here = d.route === (window.MOBILE_HEADER || {}).route;
        var a = document.createElement("a");
        a.href = D.routeHref(d.route);
        a.style.cssText = "display:flex;align-items:center;gap:14px;padding:12px 14px;margin-bottom:2px;" +
          "border-radius:10px;text-decoration:none;font-family:var(--font-sans, sans-serif);font-size:15px;" +
          "font-weight:" + (here ? "600" : "500") + ";" +
          "background:" + (here ? "var(--primary-fixed)" : "transparent") + ";" +
          "color:" + (here ? "var(--primary)" : "var(--on-surface, var(--on-surface))") + ";";
        a.appendChild(symbol(d.symbol, 20));
        a.appendChild(document.createTextNode(d.label));
        list.appendChild(a);
      });
    }

    draw(null);
    whoIsLooking(draw);

    panel.appendChild(head);
    panel.appendChild(list);
    root.appendChild(scrim);
    root.appendChild(panel);
    document.body.appendChild(root);

    drawer = { root: root, scrim: scrim, panel: panel };
    return drawer;
  }

  function openDrawer() {
    var d = buildDrawer();
    // No list means nothing to open. Should be unreachable — the header only
    // draws a hamburger where a drawer exists — but a menu that opens an empty
    // panel is worse than one that does nothing.
    if (!d) return;
    d.root.style.visibility = "visible";
    // One frame, so the closed state paints before the transition starts.
    requestAnimationFrame(function () {
      d.scrim.style.opacity = "1";
      d.panel.style.transform = "translateX(0)";
    });
    document.addEventListener("keydown", onEscape);
  }

  function closeDrawer() {
    if (!drawer) return;
    drawer.scrim.style.opacity = "0";
    drawer.panel.style.transform = "translateX(-100%)";
    // Hidden only after the slide-out, or it pops rather than closes.
    setTimeout(function () { if (drawer) drawer.root.style.visibility = "hidden"; }, 300);
    document.removeEventListener("keydown", onEscape);
  }

  function onEscape(e) { if (e.key === "Escape") closeDrawer(); }

  function build() {
    if (document.getElementById("mobile-shell-header")) return;
    var cfg = window.MOBILE_HEADER || {};

    // The page's own header goes, but its ACTIONS are adopted rather than
    // hidden with it.
    //
    // ⚠ THIS IS LOAD-BEARING. Before MS-187 a page's buttons lived in <main>,
    // so hiding the header could not lose them. Now they live in the header,
    // and a wholesale hide would take Away, New event, Add New Hymn and the
    // rest off the phone entirely — the page would still work and simply have
    // no way to do anything, which is the worst shape a regression can take.
    //
    // Adopted, not copied: one node moves, so nothing can drift and no listener
    // is rebound. .m-header--compact on this bar is what collapses them to
    // 44px glyphs, which is the size the shell's own row already draws.
    //
    // A page may also mark ONE group as [data-mobile-header-nav] — controls
    // that belong beside the title rather than out at the right edge. The
    // Order of Service's Sunday arrows are the case this exists for: they read
    // as part of the date, not as an action on it. Adopted the same way, so
    // the phone presses the same buttons the desktop does and there is no
    // second copy to keep honest.
    var adopted = null;
    var adoptedNav = null;
    try {
      document.querySelectorAll(cfg.hideSelector || "body > header").forEach(function (el) {
        if (!adopted) adopted = el.querySelector(".m-header__actions");
        if (!adoptedNav) adoptedNav = el.querySelector("[data-mobile-header-nav]");
        el.style.display = "none";
      });
    } catch (e) {}

    // A hamburger is only honest where a drawer can actually open, so a page
    // that asks for one without loading the destination list gets a back arrow.
    var isMenu = !!cfg.menu && !cfg.back && !cfg.onBack && !!window.MosaicDestinations;

    var header = document.createElement("header");
    header.id = "mobile-shell-header";
    // The compact class is how the adopted actions get the phone's metrics —
    // the rules are descendant selectors off .m-header--compact, so wearing the
    // class is all this bar has to do. The inline style below still wins on
    // background and border, which is why the two can share an element.
    header.className = "m-header m-header--compact";
    header.style.cssText = "position:sticky;top:0;left:0;right:0;z-index:1000;flex-shrink:0;" +
      "padding-top:calc(env(safe-area-inset-top, 20px) + 4px);" +
      "background:var(--surface-container-lowest);border-bottom:1px solid var(--outline-variant, rgba(0,0,0,0.12));";

    var row = document.createElement("div");
    row.style.cssText = "display:flex;align-items:center;gap:6px;height:46px;padding:0 8px 0 6px;";

    var btn = document.createElement("button");
    btn.type = "button";
    btn.id = "mobile-shell-header-lead";
    btn.setAttribute("aria-label", isMenu ? "Menu" : "Back");
    btn.style.cssText = "width:44px;height:44px;display:flex;align-items:center;justify-content:center;border:none;background:transparent;color:var(--on-surface);cursor:pointer;border-radius:10px;padding:0;";
    btn.innerHTML = isMenu ? MENU : CHEVRON;
    // ⚠ A WORD SAYS WHERE BACK GOES. A bare chevron on a page opened from
    // three places tells you nothing; "‹ Calendar" does (MOS-41).
    if (!isMenu && cfg.backLabel) {
      var word = document.createElement("span");
      word.textContent = cfg.backLabel;
      word.style.cssText = "font-family:var(--font-sans);font-size:16px;color:var(--primary);";
      btn.appendChild(word);
      btn.setAttribute("aria-label", "Back to " + cfg.backLabel);
      btn.style.width = "auto";
      btn.style.padding = "0 10px 0 2px";
      btn.style.gap = "2px";
      btn.style.color = "var(--primary)";
    }
    btn.addEventListener("click", function () {
      // A page that has moved into a sub-view owns this button while it is
      // there — see setMobileHeaderBack below.
      if (leaveSubView) { leaveSubView(); return; }
      if (cfg.onBack) { document.dispatchEvent(new CustomEvent("mobile-header:back")); return; }
      // A hamburger opens a drawer OVER THE PAGE YOU ARE ON. Navigating to the
      // app's home screen to borrow its drawer moved the ground under you —
      // the page behind the panel became somewhere else, and closing it was the
      // only way back. So the shell draws its own, from the same list.
      if (isMenu) { openDrawer(); return; }
      if (!cfg.back || cfg.back === "#back") { if (history.length > 1) history.back(); else window.location.href = "mobile.html#/home"; return; }
      window.location.href = cfg.back;
    });

    var title = document.createElement("h1");
    title.id = "mobile-shell-header-title";
    title.style.cssText = "flex:1;margin:0;min-width:0;font-family:var(--font-serif);font-size:20px;font-weight:600;letter-spacing:0.01em;color:var(--on-surface);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;";
    title.textContent = cfg.title || "";

    row.appendChild(btn);
    row.appendChild(title);
    // Sized here rather than in a stylesheet: the group is the page's own
    // markup wearing the page's own classes, and this bar is the only place it
    // has to be 40px. Any smaller and it stops being a touch target; any
    // bigger and the title starts losing words.
    if (adoptedNav) {
      adoptedNav.style.flexShrink = "0";
      adoptedNav.querySelectorAll("button").forEach(function (b) {
        b.style.width = "40px";
        b.style.height = "40px";
        b.style.padding = "0";
      });
      row.appendChild(adoptedNav);
    }
    if (adopted) row.appendChild(adopted);
    header.appendChild(row);
    document.body.insertBefore(header, document.body.firstChild);

    // Expose the header height so fixed-overlay pages can offset below it.
    document.documentElement.style.setProperty("--msh-height", header.offsetHeight + "px");
  }

  // Allow pages to update the title later (e.g. after async load).
  window.setMobileHeaderTitle = function (t) {
    var el = document.getElementById("mobile-shell-header-title");
    if (el) el.textContent = t || "";
  };

  // ── One page, several screens ───────────────────────────────────────────────
  //
  // Hymns is a list, then the hymn you opened, then the form — one document
  // wearing three faces. The bar's left button is drawn once, from MOBILE_HEADER,
  // so on the list it is rightly a hamburger and it stays a hamburger after you
  // open a hymn, leaving the page to draw its own way back somewhere in the
  // content. That is two pieces of chrome saying different things about where
  // you are, and the one in the content is the one nobody looks for.
  //
  // So a page hands the button over while it is inside a sub-view:
  //
  //   setMobileHeaderBack(() => this.backToList());   // ‹  while inside
  //   setMobileHeaderBack(null);                      // hamburger again
  //
  // `label` names WHERE IT GOES, the way a BackLink's does, and becomes the
  // button's accessible name. Nothing changes for a page that never calls this.
  var leaveSubView = null;
  var restoreGlyph = null;
  var restoreLabel = null;

  window.setMobileHeaderBack = function (handler, label) {
    var el = document.getElementById("mobile-shell-header-lead");
    if (!el) return;
    if (restoreGlyph === null) {
      restoreGlyph = el.innerHTML;
      restoreLabel = el.getAttribute("aria-label");
    }
    leaveSubView = typeof handler === "function" ? handler : null;
    if (leaveSubView) {
      el.innerHTML = CHEVRON;
      el.setAttribute("aria-label", label || "Back");
    } else {
      el.innerHTML = restoreGlyph;
      el.setAttribute("aria-label", restoreLabel || "Back");
    }
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", build);
  else build();
})();
