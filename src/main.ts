import Phaser from "phaser";
import "./style.css";
import { WorldScene } from "./scenes/WorldScene";
import { isSupabaseConfigured, supabase } from "./lib/supabase";

type Character = {
  id: string; user_id: string; name: string; class: string; level: number;
  experience: number; health: number; max_health: number; mana: number;
  max_mana: number; strength: number; agility: number; intelligence: number;
};
type Save = { position_x: number; position_y: number; current_region: string; world_state: Record<string, unknown> };

const root = document.querySelector<HTMLDivElement>("#game")!;
let game: Phaser.Game | null = null;
let activeCharacter: Character | null = null;

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as Record<string, string>)[char]!);
}

function shell(content: string) {
  root.querySelector(".auth-shell")?.remove();
  const overlay = document.createElement("div");
  overlay.className = "auth-shell";
  overlay.innerHTML = `<section class="auth-panel"><div class="eyebrow">Kroniki Upadłego Królestwa</div><div class="brand">ELDORIA</div><div class="subtitle">Świat czeka na swojego bohatera</div><div class="auth-divider"></div>${content}<div class="auth-footer">ZIELONE DOLINY · POCZĄTEK LEGENDY</div></section>`;
  root.appendChild(overlay);
  return overlay;
}

function showConfigurationError() {
  shell(`<h2 class="auth-title">Brak połączenia z królestwem</h2><p class="auth-copy">Nie skonfigurowano połączenia z Supabase. Dodaj VITE_SUPABASE_URL i VITE_SUPABASE_PUBLISHABLE_KEY w ustawieniach środowiska Vercel, a następnie wykonaj nowy deployment.</p>`);
}

function showAuth(message = "", mode: "login" | "signup" = "login") {
  const signup = mode === "signup";
  const overlay = shell(`
    <h2 class="auth-title">${signup ? "Utwórz konto poszukiwacza" : "Powrót do Eldorii"}</h2>
    <p class="auth-copy">${signup ? "Zapisz swoje imię w kronikach i rozpocznij własną legendę." : "Zaloguj się, aby odzyskać swoją postać i zapisane postępy."}</p>
    <form class="auth-form" id="auth-form">
      <label>Adres e-mail<input name="email" type="email" autocomplete="email" placeholder="bohater@eldoria.pl" required maxlength="254"></label>
      <label>Hasło<input name="password" type="password" autocomplete="${signup ? "new-password" : "current-password"}" minlength="8" placeholder="Minimum 8 znaków" required></label>
      <button class="gold-button" type="submit">${signup ? "ROZPOCZNIJ PODRÓŻ" : "WEJDŹ DO GRY"}</button>
    </form>
    <div class="auth-message" role="status">${escapeHtml(message)}</div>
    <button class="text-button" id="switch-mode">${signup ? "Masz już konto? Zaloguj się" : "Nie masz konta? Utwórz je"}</button>
    ${!signup ? '<button class="text-button" id="resend-confirmation" type="button">Wyślij ponownie e-mail aktywacyjny</button>' : ""}
  `);
  overlay.querySelector<HTMLButtonElement>("#switch-mode")!.onclick = () => showAuth("", signup ? "login" : "signup");
  overlay.querySelector<HTMLButtonElement>("#resend-confirmation")?.addEventListener("click", async () => {
    const email = (overlay.querySelector<HTMLInputElement>('input[name="email"]')?.value || "").trim();
    const status = overlay.querySelector<HTMLElement>(".auth-message")!;
    if (!email) {
      status.textContent = "Najpierw wpisz adres e-mail w polu powyżej.";
      return;
    }
    const resend = overlay.querySelector<HTMLButtonElement>("#resend-confirmation")!;
    resend.disabled = true;
    const { error } = await supabase!.auth.resend({ type: "signup", email });
    status.textContent = error
      ? "Nie udało się wysłać wiadomości: " + error.message
      : "Wysłaliśmy nowy link aktywacyjny. Sprawdź skrzynkę odbiorczą i folder SPAM.";
    resend.disabled = false;
  });
  overlay.querySelector<HTMLFormElement>("#auth-form")!.onsubmit = async (event) => {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    const button = form.querySelector<HTMLButtonElement>("button")!;
    const data = new FormData(form);
    const email = String(data.get("email")).trim();
    const password = String(data.get("password"));
    button.disabled = true;
    button.textContent = "ŁĄCZENIE...";
    const result = signup
      ? await supabase!.auth.signUp({ email, password })
      : await supabase!.auth.signInWithPassword({ email, password });
    if (result.error) {
      showAuth(result.error.message, mode);
      return;
    }
    if (signup && !result.data.session) {
      showAuth("Konto utworzone. Sprawdź pocztę i potwierdź adres e-mail, a następnie zaloguj się.", "login");
      return;
    }
    await showCharacters();
  };
}

async function showCharacters() {
  const { data: { user }, error: userError } = await supabase!.auth.getUser();
  if (userError || !user) { showAuth("Sesja wygasła. Zaloguj się ponownie."); return; }

  const { data: characters, error } = await supabase!.from("characters")
    .select("id,user_id,name,class,level,experience,health,max_health,mana,max_mana,strength,agility,intelligence")
    .order("created_at", { ascending: true });
  if (error) { showAuth("Nie udało się pobrać postaci: " + error.message); return; }

  await supabase!.from("player_profiles").upsert({
    user_id: user.id,
    display_name: (user.email?.split("@")[0] || "Wędrowiec").slice(0, 24)
  }, { onConflict: "user_id" });

  const cards = (characters || []).map((character) => `
    <button class="character-choice" data-id="${character.id}">
      <div><strong>${escapeHtml(character.name)}</strong><span>${escapeHtml(character.class)} · Poziom ${character.level}</span></div>
      <span>WYBIERZ →</span>
    </button>`).join("");

  const overlay = shell(`
    <h2 class="auth-title">Wybierz swojego bohatera</h2>
    <p class="auth-copy">Każda legenda zaczyna się od jednej decyzji.</p>
    <div class="character-list">${cards || '<p class="auth-copy">Nie masz jeszcze postaci. Stwórz pierwszego bohatera.</p>'}</div>
    ${(characters?.length || 0) < 4 ? `
    <div class="auth-divider"></div>
    <h3 class="auth-title">Nowa postać</h3>
    <form class="auth-form" id="character-form">
      <label>Imię bohatera<input name="name" minlength="2" maxlength="20" required placeholder="Np. Arvandor"></label>
      <label>Klasa<select name="class"><option value="warrior">Wojownik</option><option value="mage">Mag</option><option value="rogue">Łotrzyk</option><option value="archer">Łucznik</option></select></label>
      <button class="gold-button" type="submit">STWÓRZ POSTAĆ</button>
    </form>` : ""}
    <div class="auth-message" role="status"></div>
    <button class="text-button" id="signout">Wyloguj się</button>
  `);
  overlay.querySelectorAll<HTMLButtonElement>("[data-id]").forEach((button) => {
    button.onclick = () => {
      const selected = characters?.find((item) => item.id === button.dataset.id);
      if (selected) void enterWorld(selected as Character);
    };
  });
  overlay.querySelector<HTMLButtonElement>("#signout")!.onclick = async () => {
    await supabase!.auth.signOut();
    showAuth();
  };
  overlay.querySelector<HTMLFormElement>("#character-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    const button = form.querySelector<HTMLButtonElement>("button")!;
    const data = new FormData(form);
    button.disabled = true;
    const className = String(data.get("class")) as "warrior" | "mage" | "rogue" | "archer";
    const base = {
      warrior: { health: 140, max_health: 140, mana: 35, max_mana: 35, strength: 15, agility: 8, intelligence: 5 },
      mage: { health: 85, max_health: 85, mana: 140, max_mana: 140, strength: 5, agility: 8, intelligence: 16 },
      rogue: { health: 105, max_health: 105, mana: 55, max_mana: 55, strength: 9, agility: 16, intelligence: 7 },
      archer: { health: 100, max_health: 100, mana: 65, max_mana: 65, strength: 10, agility: 15, intelligence: 7 }
    }[className];
    const { data: created, error: createError } = await supabase!.from("characters")
      .insert({ name: String(data.get("name")).trim(), class: className, ...base })
      .select("id,user_id,name,class,level,experience,health,max_health,mana,max_mana,strength,agility,intelligence")
      .single();
    if (createError || !created) {
      overlay.querySelector(".auth-message")!.textContent = createError?.message || "Nie udało się stworzyć postaci.";
      button.disabled = false;
      return;
    }
    await enterWorld(created as Character);
  });
}

async function enterWorld(character: Character) {
  activeCharacter = character;
  const { data: save } = await supabase!.from("game_saves")
    .select("position_x,position_y,current_region,world_state")
    .eq("character_id", character.id)
    .maybeSingle();
  root.querySelector(".auth-shell")?.remove();
  game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: "game",
    backgroundColor: "#101a1c",
    scale: { mode: Phaser.Scale.RESIZE, width: "100%", height: "100%" },
    pixelArt: true,
    antialias: false,
    scene: []
  });
  game.scene.add("World", WorldScene, true, { character, save: save as Save | null });
}

if (!isSupabaseConfigured || !supabase) {
  showConfigurationError();
} else {
  void supabase.auth.getSession().then(({ data }) => {
    if (data.session) void showCharacters();
    else showAuth();
  });
  supabase.auth.onAuthStateChange((_event, session) => {
    if (!session && activeCharacter) {
      activeCharacter = null;
      game?.destroy(true);
      game = null;
      showAuth();
    }
  });
}
