<?php /* Cabeçalho do layout novo (2026-12): logótipo (página inicial do site) e menu ("Home": início dos exercícios). "Arquivo" fica marcado e abre os anos de escolaridade. */ ?>
<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=GTM-K6HC36K" height="0" width="0" style="display:none;visibility:hidden"></iframe></noscript>
<a class="ex-sr dv-skip" href="#conteudo">Saltar para o conteúdo</a>
<header class="dv-head">
  <div class="dv-head-in">
    <a class="dv-logo" href="/" title="Exames Nacionais — Ginásios da Educação Da Vinci"><img src="/images/weblogoblue-dv-200-01.svg" alt="Ginásios da Educação Da Vinci" width="170" height="47"></a>
    <nav class="dv-nav" aria-label="Principal">
      <a href="{{BASE}}">Home</a>
      <details class="dv-drop dv-on">
        <summary>Arquivo</summary>
        <ul>
          <li><a href="{{BASE}}">Exercícios por tema</a></li>
          <li><a href="/exames-nacionais-2-ano.php">Provas de Aferição 2.º ano</a></li>
          <li><a href="/exames-nacionais-4-ano.php">Provas de Aferição 4.º ano</a></li>
          <li><a href="/exames-nacionais-5-ano.php">Provas de Aferição 5.º ano</a></li>
          <li><a href="/exames-nacionais-6-ano.php">Provas de Aferição 6.º ano</a></li>
          <li><a href="/exames-nacionais-8-ano.php">Provas de Aferição 8.º ano</a></li>
          <li><a href="/exames-nacionais-9-ano.php">Provas Finais 9.º ano</a></li>
          <li><a href="/exames-nacionais-11-ano.php">Exames Nacionais 11.º ano</a></li>
          <li><a href="/exames-nacionais-12-ano.php">Exames Nacionais 12.º ano</a></li>
        </ul>
      </details>
      <a href="/blog/">Blog</a>
      <a href="/calendario_exames_nacionais_2026.php">Calendário</a>
      <a href="/cursos-universidades.php">Notas cursos</a>
      <a href="https://www.ginasiosdavinci.com/" target="_blank" rel="noopener">Da Vinci Home</a>
      <a href="/contactos.php">Contactos</a>
    </nav>
  </div>
</header>
<script>
// The Arquivo menu closes when you click elsewhere or press Escape.
(function () {
  var d = document.querySelector(".dv-drop");
  if (!d) return;
  document.addEventListener("click", function (e) { if (d.open && !d.contains(e.target)) d.open = false; });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") d.open = false; });
})();
</script>
