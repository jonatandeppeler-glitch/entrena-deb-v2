import { supabase } from './auth.js';

export async function renderProfesionalPanel(container, perfilProfe, onLogout) {
  let tabActiva = 'alumnos';
  let busqueda = '';
  let misAlumnos = [];

  const esNutri = perfilProfe.rol === 'nutricionista';
  const tituloHerramienta = esNutri ? 'Nutrición y Mediciones' : 'Rutinas y Seguimiento';

  container.innerHTML = `
    <div class="card row" style="justify-content:space-between; align-items:center;">
      <div>
        <h2 style="margin:0;">entrena.deb v2 — Panel ${esNutri ? 'Nutricionista' : 'Instructor'}</h2>
        <small>Sesión: ${perfilProfe.nombre} (${perfilProfe.email})</small>
      </div>
      <button id="btn-salir" class="secondary">Cerrar sesión</button>
    </div>

    <div class="row" style="margin-bottom:14px; gap:8px;">
      <button type="button" id="profe-nav-alumnos">Mis Alumnos (0)</button>
      <button type="button" id="profe-nav-herramienta" class="secondary">${tituloHerramienta}</button>
    </div>

    <div id="profe-feedback"></div>

    <div id="profe-vista-alumnos">
      <div class="card">
        <h3>Mis Alumnos Asignados</h3>
        <div class="row" style="margin-bottom:12px;">
          <input id="profe-buscar-alumno" type="text" placeholder="Buscar alumno por nombre o correo..." style="flex:1; min-width:220px;" />
        </div>
        <div id="profe-lista-alumnos">Cargando tus alumnos...</div>
      </div>
    </div>

    <div id="profe-vista-herramienta" style="display:none;">
      <div class="card">
        <h3>${tituloHerramienta}</h3>
        <p style="opacity:0.8;">
          ${esNutri
            ? 'Acá vas a poder cargar mediciones corporales y planes nutricionales para tus alumnos.'
            : 'Acá vas a poder armar y asignar rutinas de Fuerza e Híbrido a tus alumnos.'}
        </p>
      </div>
    </div>
  `;

  document.getElementById('btn-salir').onclick = onLogout;

  const feedback = (texto, esError = false) => {
    document.getElementById('profe-feedback').innerHTML =
      `<div class="${esError ? 'err' : 'msg'}">${texto}</div>`;
  };

  function cambiarTab(tab) {
    tabActiva = tab;
    document.getElementById('profe-vista-alumnos').style.display = tab === 'alumnos' ? 'block' : 'none';
    document.getElementById('profe-vista-herramienta').style.display = tab === 'herramienta' ? 'block' : 'none';
    document.getElementById('profe-nav-alumnos').classList.toggle('secondary', tab !== 'alumnos');
    document.getElementById('profe-nav-herramienta').classList.toggle('secondary', tab !== 'herramienta');
  }

  document.getElementById('profe-nav-alumnos').onclick = () => cambiarTab('alumnos');
  document.getElementById('profe-nav-herramienta').onclick = () => cambiarTab('herramienta');

  function renderLista() {
    const q = busqueda.toLowerCase();
    const filtrados = misAlumnos.filter(item => {
      const a = item.alumno || {};
      return !q || (a.nombre || '').toLowerCase().includes(q) || (a.email || '').toLowerCase().includes(q);
    });

    document.getElementById('profe-lista-alumnos').innerHTML = filtrados.length
      ? `
        <table>
          <thead>
            <tr>
              <th>Alumno</th>
              <th>Sede</th>
              <th>Módulos activos</th>
              <th>Acción</th>
            </tr>
          </thead>
          <tbody>
            ${filtrados.map(item => {
              const a = item.alumno || {};
              const c = item.config || {};
              const modulos = [
                c.switch_fuerza && 'Fuerza',
                c.switch_hibrido && 'Híbrido',
                c.switch_mediciones && 'Mediciones',
                c.switch_nutricion && 'Nutrición',
                c.switch_actividad_extra && 'Act. Extra'
              ].filter(Boolean);

              return `
                <tr>
                  <td>
                    <strong>${a.nombre || '-'}</strong><br/>
                    <small style="opacity:0.75;">${a.email || ''}</small>
                  </td>
                  <td>${c.sede?.nombre || '-'}</td>
                  <td>${modulos.length ? modulos.map(m => `<span class="badge">${m}</span>`).join(' ') : '<small style="opacity:0.6;">Ninguno</small>'}</td>
                  <td>
                    <button type="button" class="secondary" data-ver-alumno="${a.id}">Ver ficha</button>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      `
      : '<p style="opacity:0.7;">No tenés alumnos asignados todavía (o no coinciden con la búsqueda).</p>';

    document.querySelectorAll('[data-ver-alumno]').forEach(btn => {
      btn.onclick = () => {
        feedback(`Ficha del alumno seleccionada (ID: ${btn.dataset.verAlumno}). Próximo paso: armar la vista detalle.`);
      };
    });
  }

  document.getElementById('profe-buscar-alumno').oninput = (e) => {
    busqueda = e.target.value.trim();
    renderLista();
  };

  async function cargarMisAlumnos() {
    const { data: vinculos, error } = await supabase
      .from('profesionales_alumnos')
      .select('alumno_id, alumno:alumno_id(id, nombre, email, activo)')
      .eq('profesional_id', perfilProfe.id)
      .eq('activo', true);

    if (error) return feedback(error.message, true);

    const ids = (vinculos || []).map(v => v.alumno_id);
    let mapaConfigs = {};

    if (ids.length > 0) {
      const { data: configs } = await supabase
        .from('alumnos_config')
        .select('*, sede:sede_id(nombre)')
        .in('alumno_id', ids);

      (configs || []).forEach(c => { mapaConfigs[c.alumno_id] = c; });
    }

    misAlumnos = (vinculos || [])
      .filter(v => v.alumno && v.alumno.activo !== false)
      .map(v => ({ ...v, config: mapaConfigs[v.alumno_id] || {} }));

    document.getElementById('profe-nav-alumnos').textContent = `Mis Alumnos (${misAlumnos.length})`;
    renderLista();
  }

  await cargarMisAlumnos();
}
