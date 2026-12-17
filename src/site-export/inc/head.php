<?php /* Partilhado por todas as páginas de exercícios: ícones do site, fontes do layout (Roboto Slab e Plus Jakarta Sans, servidas em assets/v7/), estilos e MathJax. */ ?>
	<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
	<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">
	<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">
	<link rel="manifest" href="/site.webmanifest">
	<link rel="mask-icon" href="/safari-pinned-tab.svg" color="#17708a">
	<meta name="msapplication-TileColor" content="#0e2a33">
	<meta name="theme-color" content="#4ed8c3">
	<meta name="twitter:card" content="summary_large_image">
	<meta name="twitter:site" content="@GEDaVinci">

	<link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin>
<?php if (empty($baSemPublicidade)) : ?>
	<link rel="preconnect" href="https://pagead2.googlesyndication.com" crossorigin>
	<link rel="preconnect" href="https://www.googletagmanager.com" crossorigin>
<?php endif; ?>
	<link rel="preload" href="{{BASE}}assets/v7/1.ttf" as="font" type="font/ttf" crossorigin>
	<link rel="preload" href="{{BASE}}assets/v7/7.ttf" as="font" type="font/ttf" crossorigin>

	<link rel="stylesheet" href="{{BASE}}assets/ex.css">
	<link rel="stylesheet" href="{{BASE}}assets/v7.css">
	<script>
	window.MathJax = {
	  tex: {
	    inlineMath: [["$", "$"], ["\\(", "\\)"]],
	    displayMath: [["$$", "$$"], ["\\[", "\\]"]],
	    processEscapes: true,
	    macros: { sen: "\\operatorname{sen}", tg: "\\operatorname{tg}", cotg: "\\operatorname{cotg}", arcsen: "\\operatorname{arcsen}", arctg: "\\operatorname{arctg}", Arg: "\\operatorname{Arg}" }
	  },
	  startup: { typeset: false },
	  // ui/safe filters \href, \style, etc. in the exam text.
	  loader: { load: ["ui/safe"] }
	};
	</script>
	<script defer src="https://cdn.jsdelivr.net/npm/mathjax@3.2.2/es5/tex-chtml.js"></script>
	<script defer src="{{BASE}}assets/ex.js"></script>
	<script defer src="{{BASE}}assets/v7.js"></script>
