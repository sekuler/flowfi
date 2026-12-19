import { h } from "vue";
import DefaultTheme from "vitepress/theme";
import HomePage from "./HomePage.vue";
import NotFound from "./NotFound.vue";
import "./custom.css";
import "./sidebar-icons.css";
import "./home.css";

const arrow = () =>
  h("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round" }, [
    h("path", { d: "M7 17 17 7M8 7h9v9" }),
  ]);

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    app.component("HomePage", HomePage);
  },
  Layout: () =>
    h(DefaultTheme.Layout, null, {
      "not-found": () => h(NotFound),
      "nav-bar-content-after": () =>
        h("a", { class: "ff-open-app", href: "https://flowfi.finance", target: "_blank", rel: "noopener" }, ["Open app", arrow()]),
      "sidebar-nav-after": () =>
        h("a", { class: "ff-side-card", href: "https://flowfi.finance", target: "_blank", rel: "noopener" }, [
          h("img", { src: "/favicon.svg", alt: "" }),
          h("span", null, [h("strong", null, "Open FlowFi"), h("small", null, "Live on Arc Mainnet")]),
          arrow(),
        ]),
    }),
};
