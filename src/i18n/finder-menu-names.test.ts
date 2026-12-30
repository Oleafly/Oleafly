import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const FINDER_MENUS: Record<
  string,
  { services: string; quickActions: string; customize: string; changeAll: [string, string, string] }
> = {
  cs: { services: "Služby", quickActions: "Rychlé akce", customize: "Vlastní", changeAll: ["Informace", "Otevřít v aplikaci", "Změnit vše"] },
  da: { services: "Tjenester", quickActions: "Hurtige kommandoer", customize: "Tilpas", changeAll: ["Vis info", "Åbn i", "Ret alle"] },
  de: { services: "Dienste", quickActions: "Schnellaktionen", customize: "Anpassen", changeAll: ["Informationen", "Öffnen mit", "Alle ändern"] },
  en: { services: "Services", quickActions: "Quick Actions", customize: "Customize", changeAll: ["Get Info", "Open with", "Change All"] },
  es: { services: "Servicios", quickActions: "Acciones rápidas", customize: "Personalizar", changeAll: ["Obtener información", "Abrir con", "Cambiar todo"] },
  fi: { services: "Palvelut", quickActions: "Pikatoiminnot", customize: "Muokkaa", changeAll: ["Näytä tiedot", "Avaa apissa", "Vaihda kaikki"] },
  fr: { services: "Services", quickActions: "Actions rapides", customize: "Personnaliser", changeAll: ["Lire les informations", "Ouvrir avec", "Tout modifier"] },
  it: { services: "Servizi", quickActions: "Azioni rapide", customize: "Personalizza", changeAll: ["Ottieni informazioni", "Apri con", "Modifica tutti"] },
  ja: { services: "サービス", quickActions: "クイックアクション", customize: "カスタマイズ", changeAll: ["情報を見る", "このアプリケーションで開く", "すべてを変更"] },
  ko: { services: "서비스", quickActions: "빠른 동작", customize: "사용자화", changeAll: ["정보 가져오기", "다음으로 열기", "모두 변경"] },
  nb: { services: "Tjenester", quickActions: "Hurtighandlinger", customize: "Tilpass", changeAll: ["Vis info", "Åpne med", "Endre alle"] },
  nl: { services: "Voorzieningen", quickActions: "Snelle taken", customize: "Pas aan", changeAll: ["Toon info", "Open met", "Wijzig alles"] },
  pl: { services: "Usługi", quickActions: "Szybkie czynności", customize: "Dostosuj", changeAll: ["Informacje", "Otwórz w aplikacji", "Zmień wszystkie"] },
  "pt-BR": { services: "Serviços", quickActions: "Ações Rápidas", customize: "Personalizar", changeAll: ["Obter Informações", "Abrir Com", "Alterar Todos"] },
  ro: { services: "Servicii", quickActions: "Acțiuni rapide", customize: "Personalizare", changeAll: ["Obțineți informații", "Deschideți cu", "Aplicați pentru toate"] },
  ru: { services: "Службы", quickActions: "Быстрые действия", customize: "Настроить", changeAll: ["Свойства", "Открыть в приложении", "Настроить"] },
  sv: { services: "Tjänster", quickActions: "Snabbåtgärder", customize: "Anpassa", changeAll: ["Visa info", "Öppna med", "Ändra alla"] },
  tr: { services: "Servisler", quickActions: "Hızlı Eylemler", customize: "Özelleştir", changeAll: ["Bilgi Ver", "Şununla Aç", "Tümünü Değiştir"] },
  uk: { services: "Служби", quickActions: "Швидкі дії", customize: "Налаштувати", changeAll: ["Досьє", "Відкрити програмою", "Застосувати до всіх"] },
  vi: { services: "Dịch vụ", quickActions: "Thao tác nhanh", customize: "Tuỳ chỉnh", changeAll: ["Lấy thông tin", "Mở bằng", "Thay đổi tất cả"] },
  "zh-Hans": { services: "服务", quickActions: "快速操作", customize: "自定义", changeAll: ["显示简介", "打开方式", "全部更改"] },
  "zh-Hant": { services: "服務", quickActions: "快速動作", customize: "自訂", changeAll: ["取得資訊", "打開檔案的應用程式", "全部更改"] },
};

const localesDir = fileURLToPath(new URL("./locales/", import.meta.url));

function catalog(locale: string, namespace: string) {
  return JSON.parse(readFileSync(`${localesDir}${locale}/${namespace}.json`, "utf8"));
}

describe("Finder menu names in the system integration copy", () => {
  it("covers every shipped locale", () => {
    expect(Object.keys(FINDER_MENUS).sort()).toEqual(readdirSync(localesDir).sort());
  });

  it.each(Object.entries(FINDER_MENUS))(
    "uses the names macOS shows for %s",
    (locale, { services, quickActions, customize, changeAll: [getInfo, openWith, changeAll] }) => {
      const { quickAction, attention } = catalog(locale, "settings").systemIntegration;
      const offer = catalog(locale, "shell").quickActionOffer;
      const menuPath = new RegExp(`${quickActions}\\S*\\s?›\\s?\\S?${customize}(?!\\s?(?:[\\u2026\\u22ef]|\\.{3}))`);

      expect(quickAction.label).toContain(quickActions);
      expect(quickAction.description).toContain(services);
      expect(quickAction.description).not.toContain(quickActions);
      expect(quickAction.description).not.toContain(customize);
      expect(quickAction.menuHint).toMatch(menuPath);
      expect(quickAction.menuHint).toContain("{{title}}");
      expect(offer.body).toContain(services);
      expect(offer.body).toContain(quickActions);
      expect(offer.body).not.toContain(customize);
      expect(offer.added).toContain(services);
      expect(offer.added).toMatch(menuPath);
      expect(offer.addedInQuickActions).toContain(quickActions);
      expect(offer.addedInQuickActions).not.toContain(customize);
      expect(attention.noFileType.replace(/[«»「」“”\s]/g, "")).toContain(
        [getInfo, openWith, "Oleafly", changeAll].join("›").replace(/\s/g, ""),
      );
      for (const text of [
        quickAction.label,
        quickAction.description,
        quickAction.menuHint,
        offer.body,
        offer.added,
        offer.addedInQuickActions,
      ]) {
        expect(text).not.toMatch(/[\u2013\u2014]/);
      }
    },
  );
});
