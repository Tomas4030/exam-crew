<?php /* Rodapé do layout v7 (exames-davinci-v7, 2026-12) + os scripts de medição e publicidade do site, carregados ao primeiro scroll ou clique. */ ?>
<div class="v7 v7-foot"><footer class="dv-foot">
  <div class="dv-foot-in">
    <div class="dv-foot-brand">
      <a class="dv-foot-logo" href="https://www.ginasiosdavinci.com/" target="_blank" rel="noopener"><img src="{{BASE}}assets/v7/logo.svg" alt="Ginásios da Educação Da Vinci" width="150" height="41" loading="lazy"></a>
      <p>Os Ginásios da Educação Da Vinci são uma rede franchising de serviços de educação dirigidos não só a jovens, mas também a adultos. Além de explicações e apoio escolar, a marca oferece uma vasta gama de outros serviços de carácter educativo e pedagógico, dirigido a todas as idades. <a class="support" href="https://www.ginasiosdavinci.com/" target="_blank" rel="noopener">Apoio escolar</a></p>
      <div class="dv-social">
        <a href="https://www.facebook.com/davinci.portugal/" target="_blank" rel="noopener" aria-label="Facebook"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"/></svg></a>
        <a href="https://www.instagram.com/ginasios.davinci_portugal/" target="_blank" rel="noopener" aria-label="Instagram"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/></svg></a>
        <a href="https://www.youtube.com/gedavinci" target="_blank" rel="noopener" aria-label="YouTube"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="4"/><path d="M10 9l5 3-5 3z"/></svg></a>
      </div>
    </div>
    <div class="dv-foot-col">
      <p class="dv-foot-h">Serviços</p>
      <div class="dv-foot-list">
        <a href="https://www.ginasiosdavinci.com/" target="_blank" rel="noopener">Explicações</a>
        <a href="https://www.explicanet.com/" target="_blank" rel="noopener">Explicações online</a>
        <a href="https://www.salas.pt/" target="_blank" rel="noopener">Aluguer de salas</a>
        <a href="https://www.traducoes-davinci.com/" target="_blank" rel="noopener">Traduções</a>
        <a href="https://www.ginasiosdavinci.com/cursos-de-formacao/" target="_blank" rel="noopener">Formação profissional</a>
        <a href="https://www.cursos-linguas-ingles-frances-alemao.com/" target="_blank" rel="noopener">Cursos de idiomas</a>
        <a href="https://www.ginasiosdavinci.com/cursos-de-linguas/" target="_blank" rel="noopener">Idiomas online</a>
        <a href="https://www.ginasiosdavinci.com/exame_ingles_cambridge/" target="_blank" rel="noopener">Exames Inglês Cambridge</a>
        <a href="https://www.ginasiosdavinci.com/summerschool/" target="_blank" rel="noopener">Summer School</a>
      </div>
    </div>
    <div class="dv-foot-col dv-wide">
      <p class="dv-foot-h">Contactos · Master</p>
      <div class="dv-foot-list">
        <a href="tel:+351289108105">+351 289 108 105</a>
        <a href="mailto:ginasios@davinci.com.pt">ginasios@davinci.com.pt</a>
        <a href="https://www.ginasiosdavinci.com/" target="_blank" rel="noopener">www.ginasiosdavinci.com</a>
        <span>Master Office: Largo do Carmo, n.º 51, Faro</span>
      </div>
      <div class="dv-foot-list dv-foot-sep">
        <a href="https://www.ginasiosdavinci.com/contactos.php" target="_blank" rel="noopener">Contactos – Unidades</a>
        <a href="https://www.ginasiosdavinci.com/franchising.php" target="_blank" rel="noopener">Franchising</a>
        <a href="https://www.ginasiosdavinci.com/bolsa-de-colaboradores/" target="_blank" rel="noopener">Recrutamento</a>
        <a href="https://www.ginasiosdavinci.com/privacidade-websites/" target="_blank" rel="noopener">Termos de privacidade</a>
      </div>
    </div>
  </div>
  <div class="dv-foot-legal">As unidades franchisadas dos Ginásios da Educação Da Vinci são jurídica e financeiramente independentes.<br>
    <a href="https://www.livroreclamacoes.pt/Inicio/" target="_blank" rel="noopener">Livro de Reclamações</a> ·
    <a href="https://www.cniacc.pt/pt/rede-centros-de-arbitragem" target="_blank" rel="noopener">Centros de Arbitragem de Conflitos de Consumo</a></div>
</footer></div>
<?php if (empty($baSemPublicidade)) : ?>
<script>
function loadGTM() {
  if (window.gtmLoaded) return;
  window.gtmLoaded = true;
  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push({ 'gtm.start': new Date().getTime(), event: 'gtm.js' });
  var s = document.createElement('script');
  s.async = true;
  s.src = 'https://www.googletagmanager.com/gtm.js?id=GTM-K6HC36K';
  document.head.appendChild(s);
}
function loadGtag() {
  if (window.gtagLoaded) return;
  window.gtagLoaded = true;
  var s = document.createElement('script');
  s.async = true;
  s.src = 'https://www.googletagmanager.com/gtag/js?id=G-TWZ0HH97LL';
  document.head.appendChild(s);
  window.dataLayer = window.dataLayer || [];
  function gtag(){ dataLayer.push(arguments); }
  window.gtag = gtag;
  gtag('js', new Date());
  gtag('config', 'G-TWZ0HH97LL');
}
function loadAds() {
  if (window.adsLoaded) return;
  window.adsLoaded = true;
  var s = document.createElement('script');
  s.async = true;
  s.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-9617133401675015';
  s.crossOrigin = 'anonymous';
  document.head.appendChild(s);
}
function loadAllAnalytics() { loadGTM(); loadGtag(); loadAds(); }
window.addEventListener('scroll', loadAllAnalytics, { once: true });
window.addEventListener('click', loadAllAnalytics, { once: true });
</script>
<?php endif; ?>
