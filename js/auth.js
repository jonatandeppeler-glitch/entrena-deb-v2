import { renderAlumnoPanel } from './alumno-panel.js';
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js/+esm';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js';
import { renderAdminPanel } from './admin/admin-panel.js';
import { renderProfesionalPanel } from './profesional-panel.js';

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

const appEl = document.getElementById('app');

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
    await renderAlumnoPanel(appEl, perfil, cerrarSesion);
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
