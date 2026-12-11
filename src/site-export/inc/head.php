<?php /* Partilhado por todas as páginas de exercícios: ícones do site, fontes do layout (Roboto Slab e Plus Jakarta Sans), estilos e MathJax. */ ?>
	<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
	<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">
	<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">
	<link rel="manifest" href="/site.webmanifest">
	<link rel="mask-icon" href="/safari-pinned-tab.svg" color="#17708a">
	<meta name="msapplication-TileColor" content="#0e2a33">
	<meta name="theme-color" content="#4ed8c3">
	<meta name="twitter:card" content="summary_large_image">
	<meta name="twitter:site" content="@GEDaVinci">

	<link rel="preconnect" href="https://fonts.googleapis.com">
	<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
	<link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin>
	<link rel="preconnect" href="https://pagead2.googlesyndication.com" crossorigin>
	<link rel="preconnect" href="https://www.googletagmanager.com" crossorigin>
	<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=Roboto+Slab:wght@700;800;900&display=swap">

	<link rel="stylesheet" href="{{BASE}}assets/ex.css">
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
