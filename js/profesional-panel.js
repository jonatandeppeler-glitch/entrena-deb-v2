document.getElementById('profe-nav-alumnos').textContent = `Mis Alumnos (${misAlumnos.length})`;
    renderLista();
  }

  await cargarMisAlumnos();
}