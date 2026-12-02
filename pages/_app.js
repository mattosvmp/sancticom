import localFont from "next/font/local";
import Layout from "components/Layout";
import "styles/globals.css";

// Montserrat é a família da logo; Inter cuida dos textos corridos.
// As fontes ficam no próprio repositório (styles/fonts, subconjunto latino
// das versões variáveis do Google Fonts, licença OFL). Assim o build não
// depende de baixar nada do Google: o next/font/google quebrava quando o
// Google mudava o formato da resposta.
const titulos = localFont({
  src: "../styles/fonts/montserrat-latin.woff2",
  weight: "500 700",
  variable: "--fonte-titulos",
  display: "swap",
});

const textos = localFont({
  src: "../styles/fonts/inter-latin.woff2",
  weight: "100 900",
  variable: "--fonte-textos",
  display: "swap",
});

export default function App({ Component, pageProps }) {
  return (
    <div className={`${titulos.variable} ${textos.variable} app`}>
      <Layout>
        <Component {...pageProps} />
      </Layout>
    </div>
  );
}
