import { renderAlumnoPanel } from './alumno-panel.js';
import { renderAlumnoPanelV2 } from './alumno-panel-v2.js';
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js/+esm';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js';
import { renderAdminPanel } from './admin/admin-panel.js';
import { renderProfesionalPanel } from './profesional-panel.js';

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

const appEl = document.getElementById('app');
const EMAIL_PRUEBA = 'prueba@mail.com';

async function iniciar() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    mostrarLogin();
    return;
  }
  await cargarPerfilYEnrutar(session.user);
}

function mostrarLogin() {
  appEl.innerHTML = `
    <div class="card" style="max-width:420px;margin:40px auto;">
      <h2>entrena.deb v2 — Ingreso</h2>
      <form id="login-form">
        <div class="row"><input id="email" type="email" placeholder="Correo electrónico" required style="width:100%" /></div>
        <div class="row"><input id="password" type="password" placeholder="Contraseña" required style="width:100%" /></div>
        <button type="submit" style="width:100%">Entrar</button>
      </form>
      <div id="login-msg"></div>
    </div>
  `;

  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;
    const msgEl = document.getElementById('login-msg');
    msgEl.innerHTML = '<div class="msg">Validando sesión...</div>';

    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      msgEl.innerHTML = `<div class="err">Error: ${error.message}</div>`;
      return;
    }
    iniciar();
  });
}

async function montarPortalAlumno(container, perfil, onLogout) {
  const esPrueba = (perfil.email || '').toLowerCase() === EMAIL_PRUEBA;
  let version = esPrueba ? (localStorage.getItem('entrena_vista_test') || 'v1') : 'v1';

  async function renderizar() {
    container.innerHTML = '';

    const panelWrap = document.createElement('div');
    container.appendChild(panelWrap);

    if (esPrueba) {
      const btnSwitch = document.createElement('button');
      btnSwitch.textContent = version === 'v1' ? '🚀 Probar v2' : '↩️ Volver a v1';
      btnSwitch.style.cssText =
        'position:fixed; bottom:16px; right:16px; z-index:999; background:#ffc800; color:#0f172a; border:none; border-bottom:3px solid #ca8a04; border-radius:12px; padding:10px 14px; font-weight:800; cursor:pointer; box-shadow:0 4px 12px rgba(0,0,0,0.4);';
      btnSwitch.onclick = () => {
        version = version === 'v1' ? 'v2' : 'v1';
        localStorage.setItem('entrena_vista_test', version);
        renderizar();
      };
      container.appendChild(btnSwitch);
    }

    if (version === 'v2') {
      await renderAlumnoPanelV2(panelWrap, perfil, null, onLogout);
    } else {
      await renderAlumnoPanel(panelWrap, perfil, onLogout);
    }
  }

  await renderizar();
}

async function cargarPerfilYEnrutar(user) {
  const { data: perfil, error } = await supabase
    .from('perfiles')
    .select('id, nombre, email, rol, activo')
    .eq('id', user.id)
    .single();

  if (error || !perfil || !perfil.activo) {
    appEl.innerHTML = `
      <div class="card">
        <h3>Perfil no habilitado</h3>
        <p>${error?.message || 'Tu usuario no tiene un perfil activo.'}</p>
        <button id="btn-logout" class="secondary">Cerrar sesión</button>
      </div>
    `;
    document.getElementById('btn-logout').onclick = cerrarSesion;
    return;
  }

  if (perfil.rol === 'admin') {
    await renderAdminPanel(appEl, perfil, cerrarSesion);
  } else if (perfil.rol === 'instructor' || perfil.rol === 'nutricionista') {
    await renderProfesionalPanel(appEl, perfil, cerrarSesion);
  } else if (perfil.rol === 'alumno') {
    await montarPortalAlumno(appEl, perfil, cerrarSesion);
  } else {
    appEl.innerHTML = `
      <div class="card">
        <h2>Hola, ${perfil.nombre}</h2>
        <p>Rol no reconocido: <span class="badge">${perfil.rol}</span></p>
        <button id="btn-logout" class="secondary">Cerrar sesión</button>
      </div>
    `;
    document.getElementById('btn-logout').onclick = cerrarSesion;
  }
}

export async function cerrarSesion() {
  await supabase.auth.signOut();
  mostrarLogin();
}

iniciar();
