// Custom Profile: claim a unique client-sided Skycord username (@handle) and showcase any official
// Discord badges (Staff, Partner, Bug Hunter, Developer, HypeSquad, Nitro, Boosters, etc.) synced
// via Skycord's shared server registry so all Skycord users see your profile changes and rank everywhere.
let refreshCustomProfile = null;
let bcpCreateEditor = null;
const bcpSavePending = new Map();
const bcpCheckPending = new Map();

window.Skycord.definePlugin({
    id: "custom-profile",
    name: "Custom Profile",
    description: "Claim a 1+ char unique client-sided Skycord username, unlock ALL Discord avatar decorations, profile effects, nameplates & profile frames free + all 23 Discord badges, synced for all Skycord users.",
    author: "Skycord",
    version: "1.4.1",
    category: "Look",
    enabledByDefault: true,
    required: true,
    separateTab: true,
    webpack: true,

    start(api) {
        const { h } = api.ui;
        api.log("Custom Profile loaded");

        const SNOW = /^\d{17,20}$/;
        const HANDLE_RE = /^[a-zA-Z0-9_.]{1,24}$/;
        const SELF_CACHE_KEY = "skycord_custom_profile_self";
        const DECO_CACHE_KEY = "skycord_discord_decorations_v1";
        const CAT_CACHE_KEY = "skycord_discord_collectibles_v4";
        const effectConfigMap = new Map();
        const frameConfigMap = new Map();
        let cosmeticStoresPatched = false;
        const decoUrl = (asset, animate = true) =>
            `https://cdn.discordapp.com/avatar-decoration-presets/${encodeURIComponent(asset)}.png?size=96&passthrough=${animate ? "true" : "false"}`;
        const npBase = asset => {
            const s = String(asset || "").replace(/^\/+/, "");
            return s.endsWith("/") ? s : s + "/";
        };
        const npStaticUrl = asset => `https://cdn.discordapp.com/assets/collectibles/${npBase(asset)}static.png`;
        const npWebmUrl = asset => `https://cdn.discordapp.com/assets/collectibles/${npBase(asset)}asset.webm`;
        const absUrl = u => (!u ? "" : (/^https?:\/\//i.test(u) ? u : `https://cdn.discordapp.com/assets/collectibles/${String(u).replace(/^\/+/, "")}`));
        const hexStr = n => "#" + Math.max(0, Math.min(0xffffff, Number(n) || 0)).toString(16).padStart(6, "0");
        const hexInt = s => parseInt(String(s || "#000000").replace(/^#/, ""), 16) & 0xffffff;
        const THEME_PRESETS = [
            { name: "Crimson Night", colors: [0x2a0912, 0x9b1c31] },
            { name: "Sakura Glow", colors: [0x2f1325, 0xe87ea1] },
            { name: "Midnight Cobalt", colors: [0x0c162d, 0x3b82f6] },
            { name: "Void Amethyst", colors: [0x1a0f2e, 0x9333ea] },
            { name: "Cyber Mint", colors: [0x092420, 0x10b981] },
            { name: "Royal Gold", colors: [0x241a08, 0xd99b26] },
            { name: "Sunset Ember", colors: [0x2e1209, 0xf97316] },
            { name: "Neon Rose", colors: [0x270c1c, 0xf43f5e] },
            { name: "Arctic Ice", colors: [0x0e1d2f, 0x7dd3fc] },
            { name: "Obsidian Mono", colors: [0x090a0e, 0x3f4350] }
        ];
        const PALETTE_COLOR = {
            berry: "#a83878", bubble_gum: "#e573b3", clover: "#43a047", cobalt: "#3b6be0",
            crimson: "#c62828", forest: "#2e7d32", lemon: "#d4b120", sky: "#3898e2",
            teal: "#1b9b8e", violet: "#7e57c2", white: "#cfd8dc", none: "#2b2d31"
        };

        const png = b64 => "data:image/png;base64," + b64;

        const BADGES = [
            // Official & Special
            { id: "staff", group: "Official & Special", name: "Discord Staff", src: png("iVBORw0KGgoAAAANSUhEUgAAABYAAAAXCAYAAAAP6L+eAAAACXBIWXMAAAsTAAALEwEAmpwYAAACI0lEQVQ4y2NgIBb8/89YX3+fg4HaoKjnhkhR561nhZ03S6luQVHHrR6g4f+Bhj8u7ryZFrrqPzNBTQUt1yQLO24tA7kIl5rC3itCRR0334MMB1vQcfMyUI9FQedto/KOu/wYGoq7r8oDFT0Aa+i42YHPAYWdt8phBkMMv/WlqPPmVyC+XdRzWxYlUoBe3A1X2Hnzb2H7rRjcrn7ECQoKZMORfHAVrjBt5hlWoCt3Am08DlfUcfNPQcftMJyGd9yMAKr5h8XgO/X1/5lQFNfXX2EDGr4B2fCizhvhWA3uuhkIVPMZw9UdN38Ud9z0xtCAafitX0Wdt/1QIhkYUZBwxQwKhOE3PLEaDvTSRhSF3TcUIYbetAVa9hbVoFvnQfGCZvhUrGEIMfzWeqiianBc1D/lAqaIU2hhujm39ZYoUG0yzHAgezZGOGMY3nUrGMnQvSiGdt5cXV+/nwWeeTpvJQEdMR2vocgA3VCggd+BdH5x9wVusrMw2NCOW3sQht76WdB+y5eicgGfocAIcy1qv2VIfUM7bn4DYVCkEW1ofsdNTfQwLey67YGU6zaipd1ZBIvR4rYbppACBbuhiHL55gu0gmhP7sRb7DhKrZteQPwOWQPWHATKKO23/THLiVvrkZMfvMSClA3I6fTWWgKF/kLMLH0jBZuLzyFl04WEEjqoVARavg0pG2PPHKDCHii5BoRBqYL4zHPzKKHKgSwACkZs4gB31VI2oDzuMwAAAABJRU5ErkJggg==") },
            { id: "partner", group: "Official & Special", name: "Partnered Server Owner", src: png("iVBORw0KGgoAAAANSUhEUgAAACoAAAAgCAYAAABkWOo9AAAACXBIWXMAAAsTAAALEwEAmpwYAAADOklEQVRYw+1XW2wMURheFHHriwceCCGhgghFhHRnZktSUn1S4hIST8KLBxIvrKTmnNk2pXVNQ/BGREKIhEhcIxIvvLgkHpRodfdctkWISzu+M7vdbi87M9uptznJn9nsnPnmO//5v+8/E4mEIxzhCEdEiycna1Tu0Ii4iXiH+K5TLhEvdSIuGURsKG+xxxaLG6XppcAydSoeINoRPxHfgPlGJ/yWQfnO1Qk2xR9JEMyC2B6BOWxfbdwe54Wpm2KNRvgzH5g25nWC8O6IbY8aGi1uj8ZqT/sBGxDvo6asGAqyqtker1HeiOguFhfPXK29Zo8ZvGoqTgyDZC9oNyKRD1wdb5uIe/eHi5nFPdN/u4msRo30BAHNBL+t6lthVpLUPKf+AmIqbrktxx9vg5PM1dirijox0xEPYSuQABYsq+K1s1MGYTUjRbKPrGjTTFbm7BauIP8xEF4d0yNY8XmPl143LLHZsOQ2/G7ymyFkogPPLXTIWnyGykzuPuwI5A/jugWYW/H7rgeHpojjYYUmEX5lkJLjvNS/knnKoKw8U7NdU0H2Hl56QJXbQMdxFR7hT6F2ni40waAyWtC8LbHej1hArssNJydok29y82xF9E+hCUq5ruAJtlxtsWdmifihupk7UVbm8vxXRTRVeILc7pWJrA15dzLCf6MW9w8no0hGqxLTUxfDbdVoenY+4KrGTxM0Sx7CKp8b9Z1zc8r2k9ms1xoJNj8fc13Dl0m498LF8p4ootRr20DicrZz3VC9OG+ln6MWX6BephQOoSR9eu1fJOERsI8jToLDB486P+rUWUDPTEIsSzICk4uDGvwQJdOjNYhFmT5PxMOArVPGLL7SySxIjyRZddTsr15sR8BW11VJO+f01SxvHYGzQ3qgRnAwEXsCnnTuqBNTDq8+OR2LfxwA71eUyo0FDs3ioLKR4moIYoMLaHG7ZPCXgl3itMrMSb7ITPK1rr4YO5ZapqzHF0EqLvRalNtQc/DiFvWMVxZxvRgzO6b5/r4xGtpnIbu7sLojuslO6ZY8i8xZaAJ7Ncp05afFfjNVNfNS9P6Y6vfArgf2OXXgUDtpEFmj7odfrOEIx38e/wAfZgL0YwlnowAAAABJRU5ErkJggg==") },
            { id: "hypesquad_events", group: "Official & Special", name: "HypeSquad Events", src: png("iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAACXBIWXMAAAsTAAALEwEAmpwYAAACi0lEQVRYw9VXvWsUQRQ/TeFHEQQTUfEPiCIi6VIEEZPdt+eJQQ02klIIaFJaprUL2tmmSBFIc+ru7CkEk1gIKhYhCGIh+Bkk2Kh3e6fj7+3lvud2Zu9LsjCwzM6b33u/9+Y3bxOJ3fwEwroVCLr9X8ClS/sCYX/E+CKXJg/0PnrPnskLkjzwPtsT0Lxn3wfgKkddAq84Qd/wfZ3XdM2BgnCuAyioBy87IewC1kx1lwWfLgEoq2AAjllXe5WKZw0MYK6lzXKePRy/AJHvRga+toSd9+gdvH+AY9VvePwGd0A3YHclHPyOOf5muEc/YzI2F9ZUsYDoc144E1rjJxcOczHKubm95Tm8h3P4pk2fsAhsfWDMgks3EhCRPnizWalkWpLp1EDHhWvl8qEw6kra3jJ2+XjV5xPVfq1jRSusFKtmbd1UnRgpE3uQjzeKwnooM2PHW47aHz8CRhcUmvGKMeu8dCaaiMt24NPN2KLl0SRst5Si5VKyyfmmFxEq9xjVe0Ib9aPkUUS93GwfYDyPUDnHaWpYTMkPZqOBvuqoPfoetQdyf16ncuvRG4SqN6+wm9fZgcWnJtfsqMFGf3L++OmSTTaTPMlzWjvPHjHUenqpd4IWK50RLWpZE/ZaZMWCwvelYRQN1nDkxtHzmioMxqzRAUQxjUW/9JHUUOryiGUDDMZSFnJWWEOg6nWcDWOOjZxLZ7TNJii6a0KrOVP0N7xx06mDcZqOMRh+6gA494oXW229B5HjdBvgGenZx9q7RrlAoX5Iyc8YwL9RaHeqe4a2n6xLp1Q3pkIlN3N+8mx3/oZWzu0HyL2wqNTitBCr0Npoza1iC1c+21vcrvf235Cv3R0h4vdd+4f9D//Yt0IkRoTPAAAAAElFTkSuQmCC") },
            { id: "developer", group: "Official & Special", name: "Early Verified Bot Developer", src: png("iVBORw0KGgoAAAANSUhEUgAAABgAAAAYCAYAAADgdz34AAAACXBIWXMAAAsTAAALEwEAmpwYAAABvUlEQVRIx2NgGAXkAvuiGyK2+XdnEsJ2BXdnOGdfEybZArv8u9OBmv8Tg23z70wlyXDrgtvaQNf9JtqCgjt/bPLu6hFtAdDwfXhc+9wu/85bDLn8u3uJMzzvbjCq5jvv0CwosK/fzwIUr0eXA1ochD9i6+9zADXdQ9K0AqipDsWCnAeKEF/eWQS2JP/uAiTH3AOZgSdo7tQgGw52af7daiQXXoA4ZD+LbcHdN8Cwr2Wo/8+EasndKqyGOxXelAZq+gx1yeLQ0P/MYM0Fd9YgIvNuIziFFd52hPLXgtSA1EJ8BBb7DDILM1kCDcVi+BzU1HLbCOzTgrsTkYJlDswSuBn5d5aQY8FDBob/jBAL7txHSqJz0S0AOmAZ0UEECgao2GRw+OffN0CydD1GEOXf+WKfe0sGV+6tRo9kUESC+DZ5d5yheaQByfW1YMML7i5ESsY1OFORR+4tdqABt5EUrwQZCDTovXHaGVaII+5cQAr/emTDgQ58ZJz2lIukjAYyHKjxiE3mQ0Fg8Cjgy4Q2BXdDyC4qQGUTsu8wy6O7+2la2FkX3tMnqUQFumga8RbcnUazCgeEQWpHq2iyAQC7+3dRAkN2nwAAAABJRU5ErkJggg==") },
            { id: "bughunter_1", group: "Official & Special", name: "Bug Hunter", src: png("iVBORw0KGgoAAAANSUhEUgAAAB8AAAAeCAYAAADU8sWcAAAACXBIWXMAAAsTAAALEwEAmpwYAAACyElEQVRIx7WXTWgTQRTH00pV7MWPg1ZURO9+9WpNs7Pxi4JeehFBvCh+EBC91MubSWuLWD8iYhOsoFAvUap2Z2YtOQiFFikWxFsPonipVD1JPVRqfLuhuN1Mdmc37cA7hDbzm/97b978k0jUuVrfF5qIgA5D0D6MAuH0hmGxtsRKrs5icRXhLEMEm8Eo+8PgrHTiJaxfdvARu6cFVU6ooEsPQCfb7OstywZO2rATN/0aBnaDswUi6UBSwra6wYffwEZM57QWeFG9oCU87O0khy11wXGTF1HAblh03GlEQ7JsxwisiwVOSTgeGewGHXPhbsDlRLncEEf1ZBw4fs/6D6eFFIdD0cAS9sRSzdk8sdngErigd9OjV5v1U87ZtZiqp71gT/pP6isX7ElksGB/cdo9rwG/01o416QFx6YZjgo3Of2oBlcizWGfJpwNRlT9EwGPg+CmgFN6NRf0rH6T0V+GpM+CwO4DJGiXpnLo0IR/xwk4FAZerLvGSO3ejl07G3Kl/qCSKVT9SA/sPL3wIBB8VObW4KbvqrpY0G+4wQ/8/AUfjnFTsqe6UI/y+2GNlq9WCj04ODLRYf6aMxowTrOnFQbBAoBG/HNDSoDhpC72AWx6Xt3dVnYvpnfOV9fPZLh3k/f/HKPgdG0cuHLGH+R9GxD8yfcy/SYyu191UChDY8XDwUP9lEM+6bdYTkqxY6XiTT4Teh057CIS+rXgEi6qxihTXKN72m/A667NuHkuNOWye3fVIMF0L/gs0ERnEVZHen4FOxYMpheqTWHl3npVz5ivYGtU00EsaA+A50jJ07TJt7AWQVO++Twfx/inR281Gxx61XVmecOGA75GoQOKOmdiGUy8u7XAxIZ2VY3mfINkKLa7lRQUnd3v2LBaRmHMc58/xLa3uMwR2IHqL7kjWNIrqNZ0ylr7FwiaeUz9TTd8E2yl1z8XFIVbVETCLwAAAABJRU5ErkJggg==") },
            { id: "bughunter_2", group: "Official & Special", name: "Bug Hunter Level 2 (Gold)", src: png("iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAACXBIWXMAAAsTAAALEwEAmpwYAAADc0lEQVRYw+WXXUhTYRjHzTSsCAqCPoiKvi66K+qmyy68qSgCoS5KIhDyTMIiyi5UMOhCgtA+LAgrFCEiatmHZJ6jkhCKpG5zprhNJ9vOlhuunKbbv+fd0c2dczbPmXYRvfAw2Ht4/7/n87wnI+NfXxh9vA2BrkbYq7oxE4xgNhSBs84Gk6EYtrKcvyeMvJUwcVcwfHcS4Slg9Aliy14NmA3AQGkAzoZ9yy/ef20dzJwxKuJ8DoScgPt1HGCwXAJgZqsJQhQOLJ94V8EaCm9HTEB8D0z0AOPtkngkDFguxwGsJYBH8MMrHF6GsGesoEPfxg5nFvgK+D4DwX4J4LcPCfvMPM0EKvjgbt+1NAATxykO/zUEuF4A06IE8NOqBHA3MQAyvheuprXpifde2kB5/6E4fMYPOGoo9LMSwPiXxH1LEUWgZQ6AzMPXp+t9iULcUsySTlVfFS9AjzHxGevNuPi8eYUT+gHMXL8CYKhiDuB+HGC0NvGZ4WolgIf/DvBZOtqO26oQZ+Z4KKVgrD4OMFy54BkKv8uoBIhCCOd1hN9wVBWAFR8rQu/HOID1Rnx/8La6uFSQHdoBLIZjqgCs/VgbBjolcTYRY/VBs8DVmAJAYLNju0YA7qAqABtAbBBN2iQANhHn90aephaXauGC1umXTV0gKgCYIBvFMxMSwMQ36X97zeLiEsAdPTPAoQAIh0jsntQJbPl48rxWm7hkLzWM37JMKsJ3CnFWbPNvPrZYMYotesRZBN5o6f9yhfhAaSTagkEz9X0dq2h9wlojgD7uOOU+LAPowZgxl+hH0hRdaJUper9wD3nvl4mPo69od3Tfz6+nYdKwJABPa766+EjxavK8O0HcZIjQ7ynFs6KQR+bVL86HIbZuSfbieabse648abToIIpGoz6IJJMwepmUi5u4T+wOuGjBeoTr5FlEYwTOqRRd0RHydFrmuQPWgo2ax7ZXuKoBwA50ZcuLbjN5PybLewi93CF91zZkkncDi4T/rNqobVOZ9xfTuryIgikFAKUTK+R5f6Ai/igtcXrBJM+74IS7eZMs74bTKuKdsOXnpOH5XrKpJGH3wNe2X63qX8ny7oO5cEda3tNdL1nLwcXvTNbzFQvaLUydkJv+dwOfxcYrpcFBv26yDyR+hhVmipFbtoq8viV9cBSezPjf1h+0J0mJnP0OOgAAAABJRU5ErkJggg==") },
            { id: "early_supporter", group: "Official & Special", name: "Early Supporter", src: png("iVBORw0KGgoAAAANSUhEUgAAAB8AAAAWCAYAAAA4oUfxAAAACXBIWXMAAAsTAAALEwEAmpwYAAAECElEQVRIx72WbUwbdRzHSdQYY2aMJmrishd7Y6avdL7TNw7nC9FkKouZiTOypdlTWNUgLpkbk4RiZsYcKxXYA5tudUeIlRIwg7ZXelwf2fVBWq4FRh+Q9u56T72HQuvOu2KN0DJasuyffJP738P/8/997/f73dXUbDAwinsVJ8XDOCn0EonYUAa6ASz/3DCS177rzfV8cIMzfneCSBH7SVLYVvMghiRJj+Fp8RBOCV6cEqVySidiScHYOpbT1tE53ft/ZWC9TbkfI7ONi4vSk5sC4zT/uryIbz1o6Sbi87nL+ybzXXXS0pVPnXgKp2WnUgQpfFYdmOL3yPZmKwUXhRHs8tL1BruygVxPfYAg6EzhGinewnFpy4Zg2a73MFLIVQONLtA0aJ9Gbg5M2M7rBs2ab9rA1ua28ZYz3aZzPw1ZrgGg9ddBe99B9cVX9u4FHikLJgh+K0aKRCVAZCoe6bz0B3i4qTd0UN0lVazjWvbAca2+Qa19Z7Xdij0bQJUIG09c8lYFXH8jTpW687UanMm+JNv9twJIYCxXDrxIcC6TPRK4OpiYuWyMx6rRFWM88rm6a/taqRq7t8lJJrY4kfngsaYuVPXFxexXp64740lm1SbQGOmGfPhtwMJKVcvMCOsmWhLnrL1nTtmW5XqVlWpp1sxozv8G/pfJaX4OQVNLBhs7u3bhW2bmnu1P3upExXnnNB8rJxcqRl1hEZpEsztK4I7JWSh94UOPUiaK/D/stxxp7gkW4XcTjNUdxMf/hUnfnjOifUMJTpkboAzqDotSJXKhgq4EPuGZQYgfP3IV4da2Q+CXJ/vchagpgfWFMXYYphwKrK7+CKQ0wKefeR5R5kMwG6gYHhb7SuApUoifPf09zFzY4491fAwdVXdyhhHPRCEBUxkrEsKCir0K7BPVaYcCf+HF7fBK5GykUrg7LHSXdjVS7AjNJGNNLdccR7/uDegNsK0QNSks+SN41OQhx/7/nnVAENObyLxy3G9mlp2owBUBo5Ocrd/CRgGQvTvuF/y/wxnrgJW9s2K7qCrTYKSn5AbjWtUuSSE/l2DMyDQ23w+y/P2yedTDWYvwiSkhYUJ4WJFjmmdtfj4I+njEFRZ8cEx6omzGp3UH3sAcg7cXkox5IcWNBmcJ750QNmeAaLSSchpxZez2kOCVkyotR0gV5UbFGBTgTc4g8+y65Ua2v/0m1V4r4R31TPRmK2SEqSkAZPKbquu15WhhHff9qBThisj23VNyY8AeBHgFTu+rGE617/IPWPitgJm9Kj/MbRpqZlnAQh/b8HO6Fl48PzwsPa4H2R2Amd5ZlcbYly0W6dGKfiJozVs7SU3tvYLtmlpnzcMecvR1lGbXL5mzu597WMx/AImaFFhAzCbsAAAAAElFTkSuQmCC") },
            { id: "nitro", group: "Official & Special", name: "Discord Nitro", src: png("iVBORw0KGgoAAAANSUhEUgAAACoAAAAgCAYAAABkWOo9AAAACXBIWXMAAAsTAAALEwEAmpwYAAAEBUlEQVRYw91YWUwTQRjG8wmfTDTx3fhgvGKM8cEQE19UuhS1BOnuoqB9KAia4pl2hkI0gFbwLJ5RIRpBDlEEIYoCghiEAioKIkIFOYocKvqi40xN1y10t+t2q4mbfGmynfn/b/9//msCAv63R6OHgRQNtCE0TJALFQMMITSIplhIUVrjAo1GM01xolhRdQgDkZKgGDiCiVtVLFysjDU1MFBpkm6EafAdI4sKh/N8tygDX/mT7C+AQTUDg30iSs4Udn8+FthGMaDDBSJccesyYIfiZzcoCE7H5yxPYcv+oGjIKk4WC40TUhoWfQjtMV9EaSdvosMZOWhv0kW0eVuylEAbD6WNS3hq0BQqKnUWCRjXG51ON0PNmFbhxWu9Qa2FYZho90RF23dnoDvl9ah34BNyDH9zwwf8rrDkKdIZjnuz7DMI4VRXkJTx/tQ7LcTAIl9cl55ZiPoGP08iOBHkI46ezhOXR8OtLrc5XC/VLDzxizywyyV55lKxu/Uw4Z7+sUkY5K2xZBaIBBd8iSlNCQiJgEtVTKJBrU2MD6XhHCd51rQGW/UaXpjjCXjzXfyl3yYKNYBzqN8xzhFofzeASiobPOJFWw+3juyJ2XdahKx5pQ/pClITBdbUt3PKBz6OowdPWgSJllXbUC/veDyqbRVxPzDLLwARxkV8YSQw+C63tXYLknShrqmDWz/48SvattMilAFueiUUrDWtUNNQx4eKhrE4Kbe4BdDZW5zSnr4xVFrd6JUowVv7ELcv5USuAFFgEyVJUhRJvlKC6PKN+5zC2oY2SSQJHta94ALrQnaZZ6IsdIgTZU3rpEb7lZwHHNGaxteSiVbUPeeIZl4t9SyfBV1eXY9bMBqfkRQXcLSPeRJmsRZwRO19o6i0Sprr39gd3D5SuQRc3/zn0c7ASk/Ctu9KdwaES2lja5eEYHrjFkyRsUcE0lNisYwGGliF3F/15NXv3Dj0Bd2vaRYkea/KhhP/7/JaXtksVp0S5HT6aiGBsThp8xP+685+QaItbe/dar9+zymRBiVpmZxufybuGYeEhFqs+W5HoHfAUwn95Oby1JO5Ysm+yVlCZVUlBhwRywAkH5Jc6q0psX8YRcmW616aEtMm2VVJzeyfzW9mPCEq/hjKvV2D7L0jkwh22odRTtFjxOrTvHT7sJ5r83xolsOl5NfQSDOKO5iJTClZCKZlo5j9Z9DGrWZJE+qGLcb5yozQDDD5acj7gTu4UGXnfQYcV5Qkbh+Jt/xyi0IaFTLj+D6B4nOvNa3265WPijUuxNmgQu6IjH+zVeEH5v61Oypnx0Xmfxp8kXAWR/HHnVfsSkfOsxxPsio2iVhZQy7GyKhDLskwIjHJ9eQ/v1yS/evnJwXNABMB3GJeAAAAAElFTkSuQmCC") },

            // HypeSquad Houses (+ Pride)
            { id: "bravery", group: "HypeSquad Houses", name: "HypeSquad Bravery", src: png("iVBORw0KGgoAAAANSUhEUgAAAB4AAAAgCAYAAAAFQMh/AAAACXBIWXMAAAsTAAALEwEAmpwYAAACZElEQVRIx+1WO2gUQRge8YGKgoUWahRUEBWx0UIJKNYWgghaCRZa2VhZjuzMJlEQDIaEfZmggrjYKBY+QBBUELSwMBgQAmIKvd2ZTSQ+iGb95ojhuOzt/bterjEfDLs7szvf//xmmSfUZU+qJ20dIjnBfKle+1KnbR7dC8QLxP8H8SR6e7qFJJPgmKIQvwhsdQjzH/6ZVKiHfld8ANcftFDb+nB45eMKeN6D8as4oU48mZxN03QR7q/Rcyz0czYDV0b7MTdMJfWEfuDyqMN86/PKBjx/K1RcJtx/yR0nXerL5AJ09mdOWJXxktUA8/2Fqxohfsrq4NlqD+bfzH1fhYE9sa723esi3pSRW2I7CXWwntx470l9b9ZAS59nGUCIB8r3sVCPszZ1u8a3V4tOqJEwTBfXrw/JaGNuWhoRY9O7jki2OfLLetYA8PpWINWprLWQp8uC7mSrqRMYoIt5DG9NVTYiHuR6TZa3s4ZZ+hj2jkuFumqtHZ9kBTDIR5ejHXtbotUI640+/nlVM9LAjnaB9C1Jq1F9t0nCINV7z0r2ZhEahcL6OYzvRJE5zThPl8xII+FgUFP46GJtbh0+sRZe3icq29c5qXOlOmo0lmjxS1foLUbTcf+JeGCMgHR3Zo4cu7IDG70jWy/Vb5qh6o5/qbI6t0BMEVHzTkmN0XhTA+S2MILfRH2adcKYZ8edrAxg7T6EabQE6bM81SPBVC08f0TM5bQRD3OQsFag+ieBXOUVE7wcdy19nM0HQHykgf4Oe1a0k80nnB61GT35quY36abDx1aydsAcBAjtVZCeKbvHH3e4UOSmHyGJAAAAAElFTkSuQmCC") },
            { id: "brilliance", group: "HypeSquad Houses", name: "HypeSquad Brilliance", src: png("iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAACXBIWXMAAAsTAAALEwEAmpwYAAAC9ElEQVRYw8VXS2gTQRheHwc9iCi+QQ+KiOhJRERvKp5EQYj4AIut/WcjeOihJDuzur346EHEowcvImoDFRQRW+OjVauiePOix94UapJNWqvo+s9sE3aT2d3Z7UYX/ksyM/9jvu//v9G0GN9kDtZVGXRUKbmCNoj2RBiDAZtCv83IMdvoWqml+TmWNVcczMhYlREnynDdnyqF5xUTDjuaNmdWzjGz/ZjZRxXH0mAoeV2j+s74WWPkmElfUsfNFUG7zCup5Pxbb+ci3PAoDed+gztOT8/C6PumcD995/VqwL1QXAh0t8l5wyhhUuc2697XducCmPC7YpDdstJ/+BcBzLDjre8qEHQnmsr0XZX3imV/iSD84vvN1A94AoA3TdT5OZXPrq9RAGwq5VlkOoX7cyUGG9DHD39Q8NTTXqWIvSH+Z9m1GNDDBPwfK5v6JpEghZsyLIi2jeU5GQCWX2WTbGxUyYDj+PtXxax7nUxmnrtP38qdSdca5Eg49Sjc8oK1lM8uwcyuh/D8XcXMbvazizwICfaSJqZaCGVs8/SWln6BAMLN456DphFkeWTTfO+6MuveFdEdBzR3nIYieFDWNxCg2z3rzsuHGXkR0RkfI0DIUNBd8t6AJXyPV7E6wEERs5iYyMHilgCtzjVivzDEhdzHED+kEBDdJNcBYbPDZvoeXHc2bA3XBZiAHVDdu5wi/RHILpSsrqWxRzpOPtx7LYIxFzhNjipQaxxpuFfVeY2SHZj1Z4XpmNGq1plVQTxtkVqMXHWsjgWBWSP3+bTjnVRpKFmwrA6mZzGExSfMbptUsFIyEuOcYW/JDsXs8dO8xze6nTvMSnHOqJn6wWYB+iqBzBrlUivBdBxppQuKBBUspCFIOEgDJBmc+2+SrC7HMYjbbQygEPlYcRtIgntVkeUhFJZVIpcGJmYeJn2Jnmn8WeXqucRZjyZ6mklaK+8TRaWO6a4p+kRnWl/FOLWcyyjs4RddnMCwMAQuVzfiP0tfEefMv45P6aSOZgK/AAAAAElFTkSuQmCC") },
            { id: "balance", group: "HypeSquad Houses", name: "HypeSquad Balance", src: png("iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAACXBIWXMAAAsTAAALEwEAmpwYAAACBElEQVRYw8VWPUvDQBiOCg4q4uIg6Kizi64d8mFBHRwKgqDUT9RBcBEn3f0TIi46CQ7i0rsUhw6dpCCkd9ZFBAepKA5Kje+ltU2b7+aaBEK43Hv3PO9z78cJQohHLOJliaC0EMejULwK4BWZoF+ZqrvxgFOsG2+UJCzgUZJwBI+ChCd4J0n4Bu8EicDgPEnABmttgfMgERo8DAlu4O2Q4A4ehIRC8GbVsLqIjSWKMu2CShTfSTQz20SCqFu+PYdxVtD1rlrTeQvg7ZdE8EFKv+wBB049lQCjdSfZJZIRmc3MkzoC4ytPr4G0SLMTRreEL/z7cT0O1k7Nsls3xLkmpYi6YqcGOPFuyAuKNWzRhVtMGK28Jq9X0M2bSdTUuDHNI6WojjURLaFJN8fqBP5VcCeB7o90vdsMkCigAfD6FRT6TGrZ4daYgv/X7hmBd/ym3z6LkVSh0GsNXHQoE3xiG9QELyhUXYL15VZwll0BagDSRIqn7OznnvN9iRIaspsDBcYhDfO+wT2aD0QyOmZp5feuCGs+PGUP2gFZUUpqaNRpXVLLDcK6c19nHqINl2HDRau9Og1zhAu4r7sAwWfyy20/yw447z04om+u4PVgekQbzlUSP7B671ARKyx7YruSAfh2bJdS7uBBruUdA/esmFGAO5KIEtxCIg7wRr1HaVZ2w+zxByVwLBvaYM5mAAAAAElFTkSuQmCC") },
            { id: "bravery_lgbtq", group: "HypeSquad Houses", name: "HypeSquad Bravery (Pride)", src: png("iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAACXBIWXMAAAsTAAALEwEAmpwYAAAFcElEQVRYw73W34sbVRQH8PgDwV+IVOiLSi0WBfumCP4D+qRgBaH43lcf97GCCH0VRBC11lp329122+62m91Nk0mySTbJJplkMpOZyWQymUwmk2Sy7dSqtFQ8njv5MTe/6HapvRBYMpP5nNx7vnvi8+H6caGg/7zEwy+XBfh1VYTf1iT4fbMMC8EKXIiosBTT4OJ2DZbTOlzO1OEq24AVzoRrQhOuSxb4y21Yr3Rgo9qBzZoNAb0LAWMXgvhi6l2I4HtbeC2utmFbaUFKbsGO1NR8g/XTEu+cRvzMSh/fILgCF8IqLMaqLn4p1cOvsIaLr/KIixasuXjbxTc0GzZdvAvBBoVrFF4muAXZUnN3WMDpZd45s1KCs9clOIf4/A0FzhN8C/GENooXaLwFfsTXx/AbiIcm8DaNQ04wvQLOXBUcF1+X+3hlFN9BPEfwRg8vIS73cZXC6x4e1m2IIh7D69sVChebwAom5LmGVwCeuzPEmR6+FEc8iefex68SvIjnPsAVCifnPoHbLp5APIl4WvbwAm8CV6AKwHN35gN9PDqGZxHP7xE3KLw6imdEd9shj3iRa4DAGl4B5wKysxDCjo+qLn4x2e/4Pr5SHHQ8hQ86nuBux3eBwWOI1ihcoXA8d4JziPMFA0o53StgPqQ4E3HL1ns4N4ZXpuG7Lj6M2whuTeJsHaRszSvgfER1aHw5o9tXco27Q1zcb9Z7OFs073KcYQ/xXB3KGaoAbDqHzvpl1kiv5q2juPWpQdz2mXXI8WaSFfR3EE+X8kYf10HZ0bwCLsY1Z5j1XC/rK8XGxycBnsSmO7FWaf/50FkXmn+zvDm3uAhP8QX9EwFxsY9XdmqgpqpeAZeSujOeddx6jhRArgfk1mH89qG9Zj1TasYznPk2+SwAPIF4muBylnxzgmugJVWvgOV03ZmW9fVy+7PBPeRBAd0+ged+ZyTrVNxSkvVXtmTOQb9wsop545jIUnia4BrU4lQBmHVnRtb5k9TDyGK0W4fCeicwkXXJiuYE4wh9Lym6xOp5D6+5uJ6oghGreAUg7szMutY57htb5MHY8d8Psp6Sm9+R98bvE1j9cxfPUPg24nEVzKjiFYBxc2ZlHc9d8k1ZqVLjQFKx/khJTYfj9Jen3SNmdcFtOoKnKDxWAStCFbDKm8541jdqdnjT6Bzx45b7Ziw8829w67+edV1ktUNKtv4mdjxTQ7w+wKMVaDNUAddKTWeQ9bG4RQLmzddnAfm89XwmYz4367qSVl4b4gkVGjEVmoi3Igp0mLJXwHXZciZG6zDr9m3M+he+h1yVtHZMTVa7tSSFb/VwmymDHZK9AtaUlvPAuV7pnI2J9osPguuJ+rNKWvuWZL2HV0dw/ObQDcmjBfjVTnFPo1W2lB3Zen/mmWf198o7NXmQdTducQoP93C3gKDMDT8YaNw+gE3n39tcN+9nBfMr8i+WjqWY0b9U0rV7I1knTbfldvwIjq9Q64Z6cCLbOFrngnX7n73M9ULBSGD8DnOcelDM1PxTs07wqALtPm4HpX+7QfkUUMVPrKDe/TCi2fbEXJeouV7szXWBrTu47bdmZr2P270tt3dD4kd76mCm3H0Vp1tifK7TuDfXe3iVNN141sOk490tz9yKSG88VIwYBp5Oyq1Tg7nu/pgc4NRcJ6N1iI9l3XY7XvoBFvlnfPtdmZL5Kc51h+BFsu2DuZ6l8Clxs0PlO52gfNz3KFah0HgLf8kWBzg916fhbaYs7TKlo75HuXi+/YLI6vPjc30i60x5+WZAfcn3f61KWj+hpmr3xrPejCr3sePnfI9j6Un9XT2hVqmsG62w8oHvcS6TkV5pxJQ1K1L2k7/3+5z/AMTnruvLzbpOAAAAAElFTkSuQmCC") },
            { id: "brilliance_lgbtq", group: "HypeSquad Houses", name: "HypeSquad Brilliance (Pride)", src: png("iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAACXBIWXMAAAsTAAALEwEAmpwYAAAE80lEQVRYw63Wy28TRxgA8G1RS1VArVSktKqE1Kq3ckX8Db1VfalVjxzaA5dKvSH1UKmo154gQKkUAhQDgcSJY+flbOJ3/Iq9tvfpfXjf60AlgoQD4uvMOnYSe+1sAiOtZHl35rcz+803H0H4bNce1k7cWmR+uL3EXwms1DN346J9LyltTaTlrQdZ2Z7Mq+nJknolWFa/f1hzThCvq92YrX50I0xfurnAPv03ygPCAeGAcJjIyPAgp8BkQYWpkgZBSoeZmgEh2nwa4q2rYc767NDwXyH26Nh07ffxWWbz1jwHGL/Ti2c9cMaEWd6CsGBDWLS3IqL9Z4hljx4IvzlFnxybqZHjYQaG4Q8LjX6ca+MR0YE5yYF5pQkLSjMRFa0PfeFjweppNHPFF77uA29swCK6orIjR5WN00Pxq5Olkd34bRcXDobXd/D5Do5+L6P/SNGWk4I54on/ExXfGZuhE118yQde9YnLDqygVYnVbUjwZtwzJtyAex24vIMv9eEWpDgT0rR5sW+rdaK9i8cG49N9uO0fR/0ytNHKMOanOy+A9/k828UDq6J0NyE2D4Wr/Xict5wka0oYX6MNyFV1yFfUURcPRKnj43PsExcn2zO/mxT5QEL5eCKrjLVx9dB4grOCq4J2KsUYTAcvVHRYL6ubFGUdJ27Nuem1i+Nlv59GM19TzuEXDK43vglSmnlQfLVum0ne+gqPkaKNcy5e28YpDcolFSoF9TsC5/Y+HC97riEGKOptPMBEVf1ghjHGvXG01/vxG2nUB/el0BhrtC724cUGVPPKZeIOyWf68Hx72aco/afdwRrh7S8idUvB+JwXXneMFdH8cneftZr+sxdeyytA5+QkgXDHCw+W3W+u9O7ZqPj4/TnZ+XtOcV528Khkv0T4tazw6L3dz7KoL8IVjBd7cCYnA5eRLOJeQmoNwN1vjk60816Ja0Ft/raz7PYFr2dyVe38IJxfk6CeEp8R91Nyq4NPurjWxulOwFkNAHijd/CIYRxD+d3Cy57VtHd77+M+uYreGIinRZCS9WfERFZ2vPAQa8b3KyzIuvNrTLB/GfZMDY1BFZWEBw5KQrAIFO1pz5nzbrTzkXrz7KDB0SzfxNeg+2jWZyuFBl8rbH/zvTioMT5JTBZxGeWJu1stIjnPUcRfCAAc8VtPBAJwZH1dvVApKs+H4GCscJcJXMNhfKYHd8/03VtNbpKrwqNT++FZSjtVKqmk+8178dQeHOxl7lsigNLhNG08GYq70d6EFcn+LyY4Pw7Ci2X9azTzDT+4RbKbFjoG3I4hFhWQvbiyjTfaOCm5GQ7igoXyu3k9ivP4dsM5vVjWrpc60T4E19s4OFF6tPvmuHoN160tP3gSrVSaxaeazmZo/Uy+rJ9BOItxqgcXBuPPHpP0J3v3Nape/eMGZFF6zVPaiyKlvnDxdb84A84i/Ud/8GThLXS4kPvhmQ5ebWc4TzwzCEfXEhNnQwPK9AXTHFlSHHk4brwCTsvmgjAydBvh0nlZsuXXgq9yYJJcF99Y5D73lUiitHYyxpvLXZzxxqs9uDgQZ+L7zry34WMY1XEX04zROjjOu7gdZVs44CDQLmwO1XD1mq/oowVK3SyV98MFFzdI7gma+WjfVnuVhpNNCdVwuIyic1KKXZMstNVaYrLewqcamnlKW+EuGSi9GpHiMb/j/g9XMw+nvYqt8QAAAABJRU5ErkJggg==") },
            { id: "balance_lgbtq", group: "HypeSquad Houses", name: "HypeSquad Balance (Pride)", src: png("iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAACXBIWXMAAAsTAAALEwEAmpwYAAAEN0lEQVRYw8XWS28bVRQAYIsU9rxZsAEJgcSPQIgF/wB2LLvtDpZ0gYQESKgL9i0TN+64pG36cJy4mSR+xfb4bY8975ftGduJhGhDu6Aczp3xjMeOnVeTMNJoFnNH37nnnnvPhEKnvGgaFn6P8dRSQrzJMMyl0EVeDv6Qp24mRKCTCkQzapRh4NIF4i0X31bgdlaDO6wB98qd8w8iiN/y8ALilQ48aPbgIW+fXxCTuOzgywH8EW/DqjyANXUYZeCMg/DxdcS3EM+M8fuNMR5Xh7Bu7MLjzt7ZBeHhYR9XXbwcwKUJHDbwuamfQSbGuBDA9THensQTPr4LW9oQksrg9DXh4PcRX0N8UyZbDZbzOtwtm8fD1QGkcVky0ikK08U5B48QPB3A61jtDt4/Bt6HHdGG3El2B8FvzMJLBO86eMzD9RFuzsfzWCNsy4Jys3t0EN/jkXp9pbUUjiPOSBBNKS8mcWsmzhyCF7jeizJu02q9A7WqGZkbhIcvenhaeRrNaV/cLRqVFYK3RrgyhLU5eEqZmjln5Utc77Nqo/t3vWYCVzGgVdIOBkHT9MKNFY7y8ZQKf+R0uFMyfyCDH3DWdzGx/zyOwDHxZ4WWdZVl4VWc+Y/1WgeaiLdLOgisBlKO9I5RAxvhi4txHpYCOEn7SrXzJC5Z75BxMdH6dE0b5nzcmIXjzVsZtt39hHyDz7cw7X81K6aPy3kV1B0F9IwUBRLE9XtceHEV8Q1nzV28iHjNTfsj0f7JzxTAQsIYfosV/4zg21gLHp4V+0+zgn0FAF7xxter5i8ubiCug+TjMnRSEvS2xXCIirXDBKcJvoPNZYRj2gHTDnF5sJ+Q7XeDS5ZShh9vqYOCjwt2GtP+YXBMo6G+h2nfb/m45uOmi4PF8OEQWQs6KUd8vDrGV501J3t979fpot0Rdt/PyP3nGZx5Sei9Pf2+UTauTeLqBG4zQgS8OiCFtswakQO4NjDWzb3LeL5/NWvnZET7t5xg/TzrXbOof80X9cuYdlNxcGWMbwZw73KrvReJCX23reIaIw4JY+/2qvHnG7MQMvNaTX991jsu13lTzGvLDp5FPC1DNzkHDxYZnu+Uhz/Gm3E7m7Wl9L887lHeYtXPpQLOPBfEJbC3eBqO+n8kQeD5TgVwp9qTcv/flGxfazQar837lmQR035VLKj/EFybwMWj8WAQG/ou5eGk2tMyVjvZ64JdyDYHH01/065oH/CsnpYKGkzj1knwYBC41ahkAM8JeLbzFhRbvf1Ss3vFX++S/g3Pak/Es8KDKUU8Mpq5h5POBjVsLo2qcYsrGzSmHYK4McJ7hxXcSTKBxyuVP4BjcykbMA9/qZnPCoLlutQ8XD5PPBgEdjbqMLxzXnjwbwkLjmr/H7h3AQaB+5wiOGkuxqizXQgeDAJxysO7F4n7QSDYSYlh0tNfBv8PJjrg64XHL2EAAAAASUVORK5CYII=") },

            // Server Boosting Stages (1m -> 24m+)
            { id: "boosting_1", group: "Server Boosting", name: "Server Boosting (1 Month)", src: png("iVBORw0KGgoAAAANSUhEUgAAABgAAAAYCAYAAADgdz34AAAACXBIWXMAAAsTAAALEwEAmpwYAAABQUlEQVRIx+2VvUrEQBSFFwQ7H8DCp7DwNWzsrOw0sogglmJlobjCooWNjcX+qLGwFBTBLopYCP6lsFCwWVhwnZnM9TizMFdCWElMBIW98LXng8k5pFTq3786zIpxVGnld8KnMARPPaFGGusYLl4wIytGABwC2NaXxYZPq1F4UrPAN2zoyWLCJzBggoNuuBNYdukNSxjML/DUHIeXZQcH+JJskZ/zaToj5mnaLDiWJzjSIQv28IGKGsvxYZXP4cvqHqFQhgh1EizZoeefd96Fe5Jw836NUKLLhXpkgSXrNrjzTlCTZxzu2NcvLMi6De68ZUG+4kG0EoI70UaDiCVptxHrvCUQ54lwx2l0y4I020h0viqCnuGOOrVSbyPW+bSUDavaVvb7bSQ6n5X5CNgkoNljG7HO52HRiNb0Vf/n9nfuE0qIdAbf1ds9AAAAAElFTkSuQmCC") },
            { id: "boosting_2", group: "Server Boosting", name: "Server Boosting (2 Months)", src: png("iVBORw0KGgoAAAANSUhEUgAAABgAAAAYCAYAAADgdz34AAAACXBIWXMAAAsTAAALEwEAmpwYAAAAyklEQVRIx+WUPQrCQBBGUyu2gtezsNnKzT0sPYB1Ck8gBHs7XSu9gSSVzIJ+moDRGHQzu5NCHJhu9735gYmivwrE6GOOYTfwCXpQtMLikmOGUTdwZYElICqpwR8CKUk5c0VpBdeUIcH1RZJ576RRuaYc5rzFxh7fJPxOPsIPhDJDJE54iKQ13EfChnMl3gJDBrE9Vf8UrTHGQKYLDpwt2dOODW8tKeDaE+6USMC/norpPZ/wtHgje+wkKndLBOFNSQfw2k5CZ/5zcQNIIdxqKS9KjAAAAABJRU5ErkJggg==") },
            { id: "boosting_3", group: "Server Boosting", name: "Server Boosting (3 Months)", src: png("iVBORw0KGgoAAAANSUhEUgAAABgAAAAYCAYAAADgdz34AAAACXBIWXMAAAsTAAALEwEAmpwYAAAA/UlEQVRIx+2UuwrCMBSGnRVXwddzcKk4KF5w8wUEFx/A0S4+gSAuCt5AF23RxUGddOuJlN9ENBgriG0qiAayJIfvOycnSSTyUwN5xNBAIhx4GlEY1EHTPaKGZDhwgwFtQKtEgd8EuiSXMzeoK+El2sJ03TvJwXdPPJkXaI8F2ZixDVqKxF8lHJqT8CLPfOHYWBEuc84lohKTC+ouUDlV3xdkWFEKJtSX8NscsjGy130eG0wwc0YegVgz/oKPCZ41eeoMggker+mSLAm3aI0y7eQ+j9Xz0IRkyeHiRUs49ZBCXN9XocK7IkbvZ6cj89cSjXCvJAS40pOgZ/514wyEwVUF84ZvuQAAAABJRU5ErkJggg==") },
            { id: "boosting_4", group: "Server Boosting", name: "Server Boosting (6 Months)", src: png("iVBORw0KGgoAAAANSUhEUgAAABgAAAAYCAYAAADgdz34AAAACXBIWXMAAAsTAAALEwEAmpwYAAACE0lEQVRIx+2Vz2sTURDHCwp60LsePPlHeO5FEMUiWBFUBLGHJhb0bMCjelCoCOJNFKUVUaHXWqUKlWi1W21tsMmuJNmmyTZ2S5q89/aNX2dXss2Ch2yzxz6Yy/D2850fO/P6+nZOUgeD2IWUGsYDGsMo9iQLH/b6GT6HtAJeA3hGEveQSQDcPMTQxwG4bb5A2x5RBaNef3xwCvuQljeRkiIEj0iNMfkeL7SNVx0iL9ke6hncx4Fuy3GU4XYk6rvCQE7mUJAIbE6VMK4bkWyeE+GWHuoienk7BF+XK/gsPoXgTjOFxKL+iAnSePIHyHjwv40nkJfV/8KrXhaEAsddw6qeCu/HFxD1CLgoTXiUZbBCi6ZhCZf9y70LWGIdm/odgwU0ZlFWP9nfhMs+QqkXgTXU9YegFERWUBpf0PFmGWwH8FX1dvsCir4x3IVLb7ipArb6AU0G+zaDjEzRCLLctkCdprg8DixZg6BJBmsW/YKissO++D9CXAFxeR2VUzmUBxZ086nzLwvCAmdgRJpuiCwy6lcsgY0LlaHyye9UPG6gbWtXrQ056RZCcE4u4Y76GhlGfzh5SLua5sa56sHaYH6mdGIeW0LzcNKmzetiOlgbW1GLYK1cwv7YO8k9XzxSPb2c78wmEnVKTmCkdbjnrfr7bPHaysBiq0NgCVe8Y8m+CRfNvc4Za5zhadzA7p0nOLHzFwgFBjgkkAkvAAAAAElFTkSuQmCC") },
            { id: "boosting_5", group: "Server Boosting", name: "Server Boosting (9 Months)", src: png("iVBORw0KGgoAAAANSUhEUgAAABgAAAAYCAYAAADgdz34AAAACXBIWXMAAAsTAAALEwEAmpwYAAAA/ElEQVRIx+2VzwoBURSHvYR3UMqLWCvKSrJhrJUtb2BB1ta8AaXsZafYTKKGwTTlz53xc++EEO5p5i4s5tRvMXXP992ZU2cikbD+rqAhigqbogugRww/uy3otpleJeSC4nnCA7QvZIHbOkNPjmGkZluKAF6qjCywywYOOdProws0nvnpeww24ngG2+17Z299agTPcPGsVLB2XuEmG6KsSvAJzmesRvD+We5wS8UMfsEDz0AGDySgwH0LxOAARwoPJKDA/QiO+R2s7PLRJE3TBeoOUCIIxMISi+uQ29AFNb63BvwdO6582VmZRUxIyHARfnN0nD0aiIc/vP+rKz4/kWiRAU02AAAAAElFTkSuQmCC") },
            { id: "boosting_6", group: "Server Boosting", name: "Server Boosting (12 Months)", src: png("iVBORw0KGgoAAAANSUhEUgAAABgAAAAYCAYAAADgdz34AAAACXBIWXMAAAsTAAALEwEAmpwYAAACh0lEQVRIx+2U32tSYRjHZcUogoKI/of+gClRN9FVV920wdhVFKvooh9uBY6ao1ZQ1GKNRbRaNueYNBiji0HQDwh2EZRMnVqg+eOoU9kyU895zzl+e17PUTNa6UYQ1ItfX5/Xw/fzPs/7nNdg+KcG5rETM9j95wAjoht2JbkxE19bFwImE3zGI3Xr46wPvQyYBTApP94AwGiB3wj4TN3VNZu4B32iih4d4CwBNuxdH8Df5iDADGUyVI770YKbLAkzmVcAXA61uD4ADC3l+SU2w6acxB0pUDbnuk+aVmuQSWUFTvk6nGhtzHwC2zHGLBhi7nJJKsZcAyS/BCyRZks1CNdTiqfULKZkB+awa23AXeaqM+XiB3ubtEDGEZqLZBalLKZ/gPB4lNYfyO61AU7q8ytSsWo+zrQdB0nLMqCQyaqixTH6L0/xCzK1ytr5XJUK5LHj12WyiYdxQdIAl/WyZMlUJrM408wzFNMHAn1d0p+9KJVgFw81dhZj4qNqFs9odzna5ScyCpPy9FskWFgvXeW5h9K9prpJHswJX47HkeoMQPUWgIReIp5NiEAuMnVQPEzAYRZuul2zPcJivN0DLmR0cw4J6mfy/rt3wq689UZhcgvY1wzAUwGUqOb5kTQyx4JUFjKfIy3UAd65YzjlieJc4wCzsFQBxDu0OdHhrdWcd42thMJzIP1ajbpc2BaJYKsnhqOLsQaukc9mwV8F6Fru+lCizpKrEIuM/DyQeqMmQiFscQKt7ijOemM4+PsMzsc+lk07/Vg9HUl/taZvoR2bqq08Kr6CVWIYlPmV4aXynCDzMw2XKNefvJEfSF2rmP60nflF+IR1Y4L1egTsJ8ABw//x141v/5ni4B3NPlgAAAAASUVORK5CYII=") },
            { id: "boosting_7", group: "Server Boosting", name: "Server Boosting (15 Months)", src: png("iVBORw0KGgoAAAANSUhEUgAAABgAAAAYCAYAAADgdz34AAAACXBIWXMAAAsTAAALEwEAmpwYAAABx0lEQVRIx+WWPU/CQBjHGZw0DibGxDj7EcDBL+Bg4mRMdFNjHNQECMRJopOTg4OJi4uLiYvOGl9w0cH4AgpY8AUECqKAmNgrPf/eAW2suMh10iZPmrtefr/nubtea7P9qwtutGAFHWKQkH0JYfsmi1VTvw/NcJM9bNMi1tEpIphB2AEmmK2Du1XgABCS4Nrej6uebiYZqIPrAlGJac5d5NCA+4iMXY0aki1aaHhN6jKfI1lESBQSSWCXasKVwKW6vsBlRJQobgkqca+m4WeV7DDBGgUWyvONCLyG4IIcG/A4a6sfQFpLwFt7zsaKCQLKqQle0Kp9bisFX+FcFlPD1gki6qUJ/szub2wHWSYo0TzyNXiO3TUmi6pXlgg+nAqfDskETzDouXIiJCBTxfniaBLyUAiZsQiFrOYMuETu2NbNVBLwVASuXwteJ5Lt2RHpJTUYBI8nZ4wiRlI1uMzh74tlPPhpBh60NvQ2lybTHdnhm4IuyYyzSnxVOA9lgRyHJEwLnUffK+Hg0nIZ4RB9jwbQy8cEHrEZTGDDEkk1e3LEp+XyAW3BOPos+ZrpEh3O+xjcIZT5T2vCj3C9vQ80ncXR9bd/FD4BHXSI+2/+0AgAAAAASUVORK5CYII=") },
            { id: "boosting_8", group: "Server Boosting", name: "Server Boosting (18 Months)", src: png("iVBORw0KGgoAAAANSUhEUgAAABgAAAAYCAYAAADgdz34AAAACXBIWXMAAAsTAAALEwEAmpwYAAACfElEQVRIx+2VT0gUURzHBYMiokMnO9StS7cOZqfASyAEnewPYQWh0h8CXYXAwJthUBB0CYKiDpWJ4CHpkH8qUbQs3d3ZP/6ZmXZnZ2Vctt1a9b2Z9/r226H9R4ecjS7Rgy8Dvxm+n9+fee/V1PxfXhfC9XcQqX9Bul8Rb0YtOu1LeCKf4S62/wngGiKHQYDrxViH0wifPU8CJgCMSI5HuFEdIFR/HErDAYKcQOfGPsr6sWtcUB5Q0JBcxQOn0TvkMnbBx2+SWMmcC9zibzAokhgvg4yRnoppPETd1sy7nGNkZlZk3cPmMcUjUDlcTdoGhmWuoppXUuKeaP09wMf7y8yTGGTvsfLTuFwa4xh1ZjACB8PfgT4nX2W/N0DAtn4xzstyZiGhUt5rWBZj6Cq20SNA4ekK4zjX4MhZMraxKd9CZ1mE+XLZnKoE6CyDdZHvNIPAHBL2EsU3kKXYVxjVA8I8hbSYdFshpe62Jg9MiTlqkUkyoMvx6gFZ6SfzLD1HaagMph2GkAsUW3cr0ljOrbJagNRpgDpLQecWmHxNxgK2/Ii4bRbn4qcfwSuAX81g7ewSVk9HRK7PCpBtltqhUAULFUN/yWbRbX/2BMi1W63JUyFpNgdR0FrL8jc+lFGLxlM8ih77U8E4NiEhu6kq2qRb2s25Nmtv+pw6nTypoARSkG7XTDou3rnHRilrps7IQOY29ng+k7Jt8YZUi7pSXk3RmDaXNimMRT96898qcTQFDAwEE9jvHXTR7LDORDeLgE47Ap/TFDRxMKihLhTHkcUUdisGDg0AtdUd4+e1HV8uxJ6T+RX0Ylv5u0Ac0Q8J7Pxrt6ASw9F/947/AS8mRfT/LJsXAAAAAElFTkSuQmCC") },
            { id: "boosting_9", group: "Server Boosting", name: "Server Boosting (24+ Months)", src: png("iVBORw0KGgoAAAANSUhEUgAAABgAAAAYCAYAAADgdz34AAAACXBIWXMAAAsTAAALEwEAmpwYAAACV0lEQVRIx+2VTWgTQRTHU/RgtAcVBc9C72LYtFCtItZeRPFQD6Kg+HHwYHU3Fj2VilKh1A8Q7aFpIVUEiR8gHhQUESmCHrTdmmhNkE0TKohSbJrszk7+vpltNmyrTSI5eOjAH5bZ2d//zXszb32+pfHfDIw3NuCjshtxZT8+b1pfe4N3gZWIB7OIBQ2gfZmc68I6nM5t9OjUdIP7PIjNeGBtkxrCisUN4oFmgr8mk7fQlQ0Is514whl6GKBZUgU1j+8Hk5g58c2Ze0RKmMAzWhPlKfTB/3eDuajl8zC24ym38RLAcxKZSPihJDLtutSv41OOgYCLdUJRnkEvVi2+Ex/qcJOPYMBOuOpnE+zabMq8NfNTKpKdtt9bOT5sfvWsE+rjl8rXI2QeKKbF1RB3ohwhZUkTpAvMu0YzMziDtZUVXbPueT6+YnvhInWheUGE8vsqP1UqnSDNnHI/7mIluNjJ/cK86K1w9Uc3lN/rgXwoOPA3pFceg0mcw5p/ux+addsF3eUOPEe6YxfzXoDK2qqCjqXRTNolDTqwmkCGhEVsBx4jnXcLe6PqqPVJHCFppXqwVhnpoO3AH8+lR7WSOIn6ysFpbBFgw4CfMMvHUugYTaPVMbEGcJagL+hNhFKlmpxMWkqdIHixrMFoBgFKzVFdR70wIbPDIl0SQJGSyRc8pOivi/ybvXKeGiM1yH4So1ZzGUaTv3wNDBwjcOfCgrMdCBO8myXoQvmLLQaxxj1k8AOflBbAV1fRTsbT2PrHU3XVjqLTalowH1PaatPWqVct/T1rOn4DMP+HHYO6TVkAAAAASUVORK5CYII=") }
        ];
        const BADGE_MAP = new Map(BADGES.map(b => [b.id, b]));
        const BADGE_BY_NAME = new Map(BADGES.map(b => [b.name, b]));
        const BADGE_GROUPS = ["Official & Special", "HypeSquad Houses", "Server Boosting"];
        const BADGE_ALIAS = {
            hypesquad_bravery: "bravery",
            hypesquad_brilliance: "brilliance",
            hypesquad_balance: "balance",
            bug_hunter_1: "bughunter_1",
            bug_hunter_2: "bughunter_2",
            early_developer: "developer",
            active_developer: "developer",
            boost_1: "boosting_1",
            boost_2: "boosting_2",
            boost_3: "boosting_3",
            boost_6: "boosting_4",
            boost_9: "boosting_5",
            boost_12: "boosting_6",
            boost_15: "boosting_7",
            boost_18: "boosting_8",
            boost_24: "boosting_9"
        };
        const normBadges = list => [...new Set((Array.isArray(list) ? list : []).map(b => BADGE_ALIAS[b] || b).filter(b => BADGE_MAP.has(b)))];

        api.addStyle(`
        .bcp-badges-row{display:inline-flex!important;flex-wrap:wrap;align-items:center;gap:4px;margin:5px 0 2px;padding:3px 7px;border-radius:8px;
            width:fit-content;max-width:100%;position:relative;z-index:2;box-sizing:border-box;
            background:rgba(255,255,255,.08)}
        .bcp-badge-item{display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;min-width:18px;flex:none;cursor:default;
            transition:transform .12s ease}
        .bcp-badge-item:hover{transform:scale(1.12)}
        .bcp-badge-item img{width:18px;height:18px;min-width:18px;object-fit:contain;display:block;pointer-events:none}

        .bcp-ed-card,#skycord-panel .bcp-ed-card{margin:4px 0 8px;padding:16px 18px;border-radius:14px;
            background:linear-gradient(180deg,rgba(255,255,255,.04),rgba(255,255,255,.018)),#111115;
            border:1px solid rgba(255,255,255,.09);
            box-shadow:0 12px 32px rgba(0,0,0,.38);
            color:#d4d4d8;font-family:var(--ig-font,"gg sans","Inter","Segoe UI",system-ui,sans-serif)}
        .bcp-ed-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px;flex-wrap:wrap}
        .bcp-ed-title{font-size:15px;font-weight:700;color:#ffffff;letter-spacing:-.01em;display:flex;align-items:center;gap:9px}
        .bcp-ed-tag{font-size:10px;font-weight:700;padding:3px 8px;border-radius:999px;letter-spacing:.06em;text-transform:uppercase;
            color:#ffffff;background:rgba(255,255,255,.09);border:1px solid rgba(255,255,255,.18)}
        .bcp-ed-preview{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin:8px 0 12px;padding:10px 12px;border-radius:11px;
            background:rgba(0,0,0,.34);border:1px solid rgba(255,255,255,.08)}
        .bcp-ed-pv-user{display:flex;align-items:center;gap:8px;min-width:0}
        .bcp-ed-pv-at{font-size:13.5px;font-weight:700;color:#ffffff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:190px}
        .bcp-ed-pv-at.empty{color:#71717a;font-weight:500}
        .bcp-ed-pv-count{font-size:10.5px;font-weight:600;padding:2px 8px;border-radius:999px;
            color:#a1a1aa;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.09)}
        .bcp-ed-pv-badges{display:inline-flex;flex-wrap:wrap;align-items:center;gap:5px;min-height:22px}
        .bcp-ed-pv-badges img{width:18px;height:18px;object-fit:contain;display:block;cursor:pointer;transition:transform .16s cubic-bezier(.22,1,.36,1)}
        .bcp-ed-pv-badges img:hover{transform:scale(1.18)}
        .bcp-ed-pv-none{font-size:11.5px;color:#71717a}

        .bcp-ed-sec{margin-top:12px}
        .bcp-ed-sec-h{display:flex;align-items:center;justify-content:space-between;font-size:10.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;
            color:#71717a;margin-bottom:7px;padding-left:2px}
        .bcp-ed-grid,#skycord-panel .bcp-ed-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(44px,1fr));gap:7px}
        .bcp-ed-card button.bcp-ed-b,#skycord-panel .bcp-ed-card button.bcp-ed-b{
            position:relative;display:flex;align-items:center;justify-content:center;width:100%;height:42px;border-radius:10px;cursor:pointer;
            background:rgba(255,255,255,.038);border:1px solid rgba(255,255,255,.085);box-sizing:border-box;
            transition:transform .18s cubic-bezier(.22,1,.36,1),border-color .18s cubic-bezier(.22,1,.36,1),background-color .18s cubic-bezier(.22,1,.36,1),box-shadow .18s cubic-bezier(.22,1,.36,1)}
        .bcp-ed-card button.bcp-ed-b:hover,#skycord-panel .bcp-ed-card button.bcp-ed-b:hover{
            transform:translateY(-2px);background:rgba(255,255,255,.09);border-color:rgba(255,255,255,.28)}
        .bcp-ed-card button.bcp-ed-b.on,#skycord-panel .bcp-ed-card button.bcp-ed-b.on{
            background:rgba(255,255,255,.14);border-color:#ffffff;
            box-shadow:0 0 14px rgba(255,255,255,.16)}
        .bcp-ed-card button.bcp-ed-b.on::after,#skycord-panel .bcp-ed-card button.bcp-ed-b.on::after{
            content:"";position:absolute;top:4px;right:4px;width:5px;height:5px;border-radius:50%;
            background:#ffffff;box-shadow:0 0 6px rgba(255,255,255,.95)}
        .bcp-ed-b img{width:22px;height:22px;object-fit:contain;display:block;pointer-events:none;transition:transform .18s cubic-bezier(.22,1,.36,1)}
        .bcp-ed-card button.bcp-ed-b:hover img{transform:scale(1.1)}
        .bcp-ed-hover{margin-top:10px;font-size:11.5px;color:#71717a;min-height:16px}
        .bcp-ed-hover b{color:#ffffff;font-weight:700}

        .bcp-ed-in-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:8px 0}
        .bcp-ed-in{flex:1;min-width:160px;height:36px;padding:0 12px;border-radius:9px;outline:none;font:600 13px var(--ig-font,"gg sans",system-ui,sans-serif);
            color:#ffffff;background:rgba(255,255,255,.045);border:1px solid rgba(255,255,255,.11);
            transition:border-color .18s cubic-bezier(.22,1,.36,1),background-color .18s cubic-bezier(.22,1,.36,1),box-shadow .18s cubic-bezier(.22,1,.36,1)}
        .bcp-ed-in:hover{background:rgba(255,255,255,.075);border-color:rgba(255,255,255,.22)}
        .bcp-ed-in:focus{border-color:rgba(255,255,255,.72);box-shadow:0 0 0 3px rgba(255,255,255,.1)}
        .bcp-ed-card button.bcp-ed-btn,#skycord-panel .bcp-ed-card button.bcp-ed-btn{
            display:inline-flex;align-items:center;justify-content:center;height:36px;padding:0 15px;border-radius:9px;border:none;cursor:pointer;
            font:700 12.5px var(--ig-font,"gg sans",system-ui,sans-serif);color:#09090b;background:#ffffff;
            box-shadow:0 4px 14px rgba(255,255,255,.14);
            transition:background-color .18s cubic-bezier(.22,1,.36,1),box-shadow .18s cubic-bezier(.22,1,.36,1),transform .14s cubic-bezier(.22,1,.36,1)}
        .bcp-ed-card button.bcp-ed-btn:hover,#skycord-panel .bcp-ed-card button.bcp-ed-btn:hover{background:#e4e4e7;box-shadow:0 6px 20px rgba(255,255,255,.22);transform:translateY(-1px)}
        .bcp-ed-card button.bcp-ed-btn:active,#skycord-panel .bcp-ed-card button.bcp-ed-btn:active{transform:scale(.97)}
        .bcp-ed-card button.bcp-ed-btn.ghost,#skycord-panel .bcp-ed-card button.bcp-ed-btn.ghost{
            height:32px;padding:0 12px;background:rgba(255,255,255,.05);color:#e4e4e7;box-shadow:inset 0 0 0 1px rgba(255,255,255,.11)}
        .bcp-ed-card button.bcp-ed-btn.ghost:hover,#skycord-panel .bcp-ed-card button.bcp-ed-btn.ghost:hover{
            background:rgba(255,255,255,.11);color:#ffffff;box-shadow:inset 0 0 0 1px rgba(255,255,255,.24);transform:none}
        .bcp-ed-status{font-size:12px;min-height:16px;margin-top:4px;color:#a1a1aa}
        .bcp-ed-status.ok{color:#4ade80}
        .bcp-ed-status.bad{color:#f25f66}

        .bcp-ed-pv-av-wrap{position:relative;width:40px;height:40px;flex:none;display:flex;align-items:center;justify-content:center}
        .bcp-ed-pv-av{width:32px;height:32px;border-radius:50%;object-fit:cover;display:block;background:rgba(255,255,255,.08)}
        .bcp-ed-pv-deco{position:absolute;inset:0;width:40px;height:40px;object-fit:contain;pointer-events:none;z-index:2}
        .bcp-ed-tabs{display:flex;gap:6px;flex-wrap:wrap;margin:10px 0 12px}
        .bcp-ed-card button.bcp-ed-tab,#skycord-panel .bcp-ed-card button.bcp-ed-tab{
            flex:1 1 auto;min-width:92px;display:inline-flex;align-items:center;justify-content:center;gap:5px;height:33px;padding:0 12px;border-radius:9px;cursor:pointer;
            font:600 12px var(--ig-font,"gg sans",system-ui,sans-serif);color:#a1a1aa;
            background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.085);white-space:nowrap;
            transition:background-color .2s cubic-bezier(.22,1,.36,1),color .2s cubic-bezier(.22,1,.36,1),border-color .2s cubic-bezier(.22,1,.36,1),box-shadow .2s cubic-bezier(.22,1,.36,1)}
        .bcp-ed-card button.bcp-ed-tab:hover,#skycord-panel .bcp-ed-card button.bcp-ed-tab:hover{
            color:#ffffff;background:rgba(255,255,255,.085);border-color:rgba(255,255,255,.18)}
        .bcp-ed-card button.bcp-ed-tab.on,#skycord-panel .bcp-ed-card button.bcp-ed-tab.on{
            color:#09090b;background:#ffffff;border-color:#ffffff;font-weight:700;
            box-shadow:0 4px 16px rgba(255,255,255,.16)}
        .bcp-deco-bar{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:6px 0}
        .bcp-deco-cats{display:flex;gap:5px;flex-wrap:nowrap;overflow-x:auto;padding:2px 0 6px;scrollbar-width:thin}
        .bcp-ed-card button.bcp-deco-cat,#skycord-panel .bcp-ed-card button.bcp-deco-cat{
            flex:none;height:26px;padding:0 10px;border-radius:999px;cursor:pointer;font:600 11.5px var(--ig-font,"gg sans",system-ui,sans-serif);
            color:#a1a1aa;background:rgba(255,255,255,.045);border:1px solid rgba(255,255,255,.09);white-space:nowrap;
            transition:background-color .16s cubic-bezier(.22,1,.36,1),color .16s cubic-bezier(.22,1,.36,1)}
        .bcp-ed-card button.bcp-deco-cat:hover,#skycord-panel .bcp-ed-card button.bcp-deco-cat:hover{color:#ffffff;background:rgba(255,255,255,.09)}
        .bcp-ed-card button.bcp-deco-cat.on,#skycord-panel .bcp-ed-card button.bcp-deco-cat.on{
            color:#09090b;background:#ffffff;border-color:#ffffff;font-weight:700}
        .bcp-deco-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(58px,1fr));gap:7px;max-height:360px;overflow-y:auto;padding:3px 2px}
        .bcp-ed-card button.bcp-deco-tile,#skycord-panel .bcp-ed-card button.bcp-deco-tile{
            position:relative;display:flex;align-items:center;justify-content:center;width:100%;height:58px;border-radius:10px;cursor:pointer;
            background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.09);box-sizing:border-box;
            content-visibility:auto;contain-intrinsic-size:58px 58px;
            transition:transform .18s cubic-bezier(.22,1,.36,1),border-color .18s cubic-bezier(.22,1,.36,1),background-color .18s cubic-bezier(.22,1,.36,1),box-shadow .18s cubic-bezier(.22,1,.36,1)}
        .bcp-ed-card button.bcp-deco-tile:hover,#skycord-panel .bcp-ed-card button.bcp-deco-tile:hover{
            transform:translateY(-2px);background:rgba(255,255,255,.1);border-color:rgba(255,255,255,.28)}
        .bcp-ed-card button.bcp-deco-tile.on,#skycord-panel .bcp-ed-card button.bcp-deco-tile.on{
            background:rgba(255,255,255,.14);border-color:#ffffff;box-shadow:0 0 14px rgba(255,255,255,.18)}
        .bcp-deco-tile-av{width:32px;height:32px;border-radius:50%;object-fit:cover;opacity:.85;pointer-events:none}
        .bcp-deco-tile-fg{position:absolute;width:44px;height:44px;object-fit:contain;pointer-events:none}

        .bcp-fx-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(92px,1fr));gap:7px;max-height:360px;overflow-y:auto;padding:3px 2px}
        .bcp-ed-card button.bcp-fx-tile,#skycord-panel .bcp-ed-card button.bcp-fx-tile{
            position:relative;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;width:100%;height:118px;border-radius:10px;overflow:hidden;cursor:pointer;
            background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.09);box-sizing:border-box;
            content-visibility:auto;contain-intrinsic-size:92px 118px;
            transition:transform .18s cubic-bezier(.22,1,.36,1),border-color .18s cubic-bezier(.22,1,.36,1),box-shadow .18s cubic-bezier(.22,1,.36,1)}
        .bcp-ed-card button.bcp-fx-tile:hover,#skycord-panel .bcp-ed-card button.bcp-fx-tile:hover{transform:translateY(-2px);border-color:rgba(255,255,255,.32)}
        .bcp-ed-card button.bcp-fx-tile.on,#skycord-panel .bcp-ed-card button.bcp-fx-tile.on{
            border-color:#ffffff;box-shadow:0 0 14px rgba(255,255,255,.22)}
        .bcp-fx-img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;pointer-events:none}
        .bcp-fr-img{position:absolute;inset:4px 4px 20px;width:calc(100% - 8px);height:calc(100% - 24px);object-fit:contain;pointer-events:none}
        .bcp-fx-lbl{position:relative;z-index:2;width:100%;padding:4px 5px;font-size:10px;font-weight:700;color:#fff;text-align:center;
            background:linear-gradient(transparent,rgba(0,0,0,.86));white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-sizing:border-box}

        .bcp-np-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:7px;max-height:360px;overflow-y:auto;padding:3px 2px}
        .bcp-ed-card button.bcp-np-tile,#skycord-panel .bcp-ed-card button.bcp-np-tile{
            position:relative;display:flex;align-items:center;gap:8px;width:100%;height:48px;padding:0 10px;border-radius:10px;overflow:hidden;cursor:pointer;
            background:rgba(255,255,255,.045);border:1px solid rgba(255,255,255,.1);box-sizing:border-box;text-align:left;
            content-visibility:auto;contain-intrinsic-size:170px 48px;
            transition:transform .18s cubic-bezier(.22,1,.36,1),border-color .18s cubic-bezier(.22,1,.36,1),box-shadow .18s cubic-bezier(.22,1,.36,1)}
        .bcp-cat-meta{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:2px 0 6px;font-size:11px;color:#a1a1aa;padding:0 2px}
        .bcp-ed-card button.bcp-cat-all-btn,#skycord-panel .bcp-ed-card button.bcp-cat-all-btn{
            height:22px;padding:0 9px;border-radius:999px;cursor:pointer;font:600 10.5px var(--ig-font,"gg sans",system-ui,sans-serif);
            color:#e4e4e7;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.14);transition:background-color .14s}
        .bcp-ed-card button.bcp-cat-all-btn:hover,#skycord-panel .bcp-ed-card button.bcp-cat-all-btn:hover{background:rgba(255,255,255,.16);color:#ffffff}
        .bcp-ed-card button.bcp-np-tile:hover,#skycord-panel .bcp-ed-card button.bcp-np-tile:hover{transform:translateY(-1px);border-color:rgba(255,255,255,.32)}
        .bcp-ed-card button.bcp-np-tile.on,#skycord-panel .bcp-ed-card button.bcp-np-tile.on{
            border-color:#ffffff;box-shadow:0 0 14px rgba(255,255,255,.22)}
        .bcp-np-bg{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;pointer-events:none;z-index:1}
        .bcp-np-av{position:relative;z-index:2;width:28px;height:28px;border-radius:50%;object-fit:cover;flex:none;box-shadow:0 1px 4px rgba(0,0,0,.5)}
        .bcp-np-name{position:relative;z-index:2;font-size:11.5px;font-weight:700;color:#fff;text-shadow:0 1px 4px rgba(0,0,0,.85);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}

        .bcp-th-presets{display:grid;grid-template-columns:repeat(auto-fill,minmax(126px,1fr));gap:7px;margin:6px 0 10px}
        .bcp-ed-card button.bcp-th-chip,#skycord-panel .bcp-ed-card button.bcp-th-chip{
            display:flex;align-items:center;gap:7px;height:35px;padding:0 10px;border-radius:9px;cursor:pointer;font:600 11.5px var(--ig-font,"gg sans",system-ui,sans-serif);
            color:#e4e4e7;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.09);box-sizing:border-box;
            transition:transform .16s cubic-bezier(.22,1,.36,1),border-color .16s cubic-bezier(.22,1,.36,1),background-color .16s cubic-bezier(.22,1,.36,1)}
        .bcp-ed-card button.bcp-th-chip:hover,#skycord-panel .bcp-ed-card button.bcp-th-chip:hover{transform:translateY(-1px);border-color:rgba(255,255,255,.28);background:rgba(255,255,255,.08)}
        .bcp-ed-card button.bcp-th-chip.on,#skycord-panel .bcp-ed-card button.bcp-th-chip.on{
            border-color:#ffffff;background:rgba(255,255,255,.12);color:#ffffff;box-shadow:0 0 12px rgba(255,255,255,.16)}
        .bcp-th-sw{width:18px;height:18px;border-radius:50%;flex:none;border:1px solid rgba(255,255,255,.25)}
        .bcp-th-pick-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:9px 11px;border-radius:10px;background:rgba(0,0,0,.28);border:1px solid rgba(255,255,255,.08)}
        .bcp-th-lbl{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;color:#d4d4d8}
        .bcp-th-lbl input[type=color]{width:28px;height:24px;border:none;border-radius:6px;background:transparent;cursor:pointer;padding:0}
        .bcp-deco-empty{padding:18px 10px;text-align:center;font-size:12px;color:#71717a;background:rgba(0,0,0,.24);border-radius:10px}
        .bcp-hs-box{margin-top:10px;padding:11px 12px;border-radius:11px;background:rgba(255,255,255,.028);border:1px solid rgba(255,255,255,.08)}
        .bcp-hs-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:8px}
        .bcp-ed-card button.bcp-hs-btn,#skycord-panel .bcp-ed-card button.bcp-hs-btn{
            display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 11px;border-radius:9px;cursor:pointer;
            font:600 11.5px var(--ig-font,"gg sans",system-ui,sans-serif);color:#d4d4d8;
            background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.1);
            transition:transform .16s cubic-bezier(.22,1,.36,1),background-color .16s cubic-bezier(.22,1,.36,1),border-color .16s cubic-bezier(.22,1,.36,1),color .16s cubic-bezier(.22,1,.36,1)}
        .bcp-ed-card button.bcp-hs-btn:hover,#skycord-panel .bcp-ed-card button.bcp-hs-btn:hover{
            transform:translateY(-1px);background:rgba(255,255,255,.09);border-color:rgba(255,255,255,.32);color:#ffffff}
        .bcp-ed-card button.bcp-hs-btn.on,#skycord-panel .bcp-ed-card button.bcp-hs-btn.on{
            background:#ffffff;border-color:#ffffff;color:#09090b;font-weight:700;box-shadow:0 4px 14px rgba(255,255,255,.16)}
        .bcp-ed-card button.bcp-hs-btn:disabled,#skycord-panel .bcp-ed-card button.bcp-hs-btn:disabled{opacity:.5;cursor:default;transform:none}
        .bcp-hs-btn img{width:16px;height:16px;object-fit:contain;flex:none;pointer-events:none}
        .bcp-hs-sub{font-size:11px;color:#71717a;margin-top:7px}

        .bcp-af-card{
            margin-top:12px;padding:13px 15px;border-radius:13px;
            background:#111115;border:1px solid rgba(255,255,255,.09);
            box-sizing:border-box;display:flex;flex-direction:column;gap:8px;
        }
        .bcp-af-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
        .bcp-af-title{font:700 13.5px var(--ig-font,"gg sans",system-ui,sans-serif);color:#ffffff;display:flex;align-items:center;gap:7px}
        .bcp-af-pill{
            font:700 10px/1 var(--ig-font,"gg sans",system-ui,sans-serif);text-transform:uppercase;letter-spacing:.05em;
            padding:3px 8px;border-radius:999px;
            color:#ffffff;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.2);
        }
        .bcp-af-sub{font-size:12px;color:#a1a1aa}
        .bcp-af-row{
            display:flex;align-items:center;gap:8px;padding:5px 6px 5px 12px;border-radius:10px;
            background:rgba(255,255,255,.045);border:1px solid rgba(255,255,255,.11);
            transition:border-color .16s cubic-bezier(.22,1,.36,1);
        }
        .bcp-af-row:focus-within{border-color:rgba(255,255,255,.68)}
        .bcp-af-in{
            flex:1;min-width:0;border:none;outline:none;background:transparent;
            color:#ffffff;font:500 13.5px var(--ig-font,"gg sans",system-ui,sans-serif);height:32px;
        }
        .bcp-af-btn{
            height:32px;padding:0 14px;border:none;border-radius:8px;cursor:pointer;flex:none;
            font:700 12.5px var(--ig-font,"gg sans",system-ui,sans-serif);
            background:#ffffff;color:#09090b;
            transition:background-color .15s ease,transform .12s ease;
        }
        .bcp-af-btn:hover{background:#e4e4e7}
        .bcp-af-btn:active{transform:scale(.97)}
        .bcp-af-btn:disabled{opacity:.45;cursor:default;transform:none}
        .bcp-af-status{font-size:12px;font-weight:600;min-height:16px;color:#a1a1aa}
        .bcp-af-status.ok{color:#4ade80}
        .bcp-af-status.err{color:#f25f66}
        .bcp-af-note-wrap{
            position:relative;padding:8px 12px 22px;border-radius:10px;
            background:rgba(255,255,255,.045);border:1px solid rgba(255,255,255,.11);
            transition:border-color .16s cubic-bezier(.22,1,.36,1);
        }
        .bcp-af-note-wrap:focus-within{border-color:rgba(255,255,255,.68)}
        .bcp-af-note-in{
            width:100%;min-height:42px;max-height:96px;border:none;outline:none;background:transparent;resize:none;
            color:var(--text-normal,#eef2f7);font:500 13.5px/1.35 var(--font-primary,sans-serif);
        }
        .bcp-af-note-cnt{
            position:absolute;right:12px;bottom:6px;font:600 11px var(--font-primary,sans-serif);
            color:var(--text-muted,#7c8390);pointer-events:none;font-variant-numeric:tabular-nums;
        }
        .bcp-af-note-hint{font-size:11.5px;color:var(--text-muted,#8a93a2);margin-top:-2px}
        `);

        // ---------- user identity & profile lookup ----------
        let cachedSelfId = null;
        const myId = () => {
            if (cachedSelfId) return cachedSelfId;
            try {
                const US = api.stores.get("UserStore");
                const u = US && US.getCurrentUser && US.getCurrentUser();
                if (u && SNOW.test(String(u.id))) { cachedSelfId = String(u.id); return cachedSelfId; }
            } catch { }
            try {
                const v = localStorage.getItem("user_id_cache");
                if (v) { const s = String(JSON.parse(v)); if (SNOW.test(s)) { cachedSelfId = s; return s; } }
            } catch { }
            try {
                const raw = localStorage.getItem("token");
                if (raw) {
                    const tok = JSON.parse(raw);
                    const id = atob(String(tok).split(".")[0].replace(/-/g, "+").replace(/_/g, "/"));
                    if (SNOW.test(id)) { cachedSelfId = id; return id; }
                }
            } catch { }
            return null;
        };

        const fiberOf = el => { try { for (const k of Object.keys(el)) if (k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$")) return el[k]; } catch { } return null; };
        const ownerId = el => {
            try {
                let f = fiberOf(el);
                for (let i = 0; f && i < 65; i++, f = f.return) {
                    const p = f.memoizedProps;
                    if (!p || typeof p !== "object") continue;
                    for (const x of [p.user && p.user.id, p.currentUser && p.currentUser.id, p.recipient && p.recipient.id,
                                     p.userId, p.user_id, p.profileUser && p.profileUser.id, p.targetUser && p.targetUser.id,
                                     p.member && p.member.userId, p.profile && p.profile.userId, p.displayProfile && p.displayProfile.userId]) {
                        if (typeof x === "string" && SNOW.test(x)) return x;
                    }
                    if (p.channel && Array.isArray(p.channel.rawRecipients) && p.channel.rawRecipients.length === 1 && SNOW.test(String(p.channel.rawRecipients[0].id))) {
                        return String(p.channel.rawRecipients[0].id);
                    }
                }
                if (el.closest && el.closest('[class*="accountProfilePopout"], [class*="accountProfileCard"], [class*="profileCustomization"]')) return myId();
            } catch { }
            return null;
        };

        let MS = null, SC = null;
        const msgAuthorId = el => {
            try {
                const rep = el.closest && el.closest('[class*="repliedMessage_"], [class*="threadMessageAccessory_"]');
                const row = el.closest && el.closest('[id^="chat-messages-"]');
                if (!row) return null;
                const m = /chat-messages-(?:(\d+)-)?(\d+)/.exec(row.id);
                if (!m) return null;
                MS = MS || api.stores.get("MessageStore");
                SC = SC || api.stores.get("SelectedChannelStore");
                const cid = m[1] || (SC && SC.getChannelId && SC.getChannelId());
                const msg = MS && MS.getMessage && MS.getMessage(cid, m[2]);
                if (rep) {
                    const oid = ownerId(el);
                    if (oid) return oid;
                    const ref = msg && msg.messageReference;
                    const rmsg = (msg && msg.referenced_message) || (ref && MS && MS.getMessage && MS.getMessage(ref.channel_id || cid, ref.message_id));
                    return (rmsg && rmsg.author && rmsg.author.id) ? String(rmsg.author.id) : null;
                }
                return (msg && msg.author && msg.author.id) ? String(msg.author.id) : null;
            } catch { return null; }
        };

        let cachedLocalSelf = null;
        let cachedProfiles = null;
        let cachedRegRef = null;
        let cachedMeId = null;

        let profileVer = 1;
        const invalidateProfileCache = () => {
            cachedLocalSelf = null;
            cachedProfiles = null;
            profileVer++;
        };

        const readLocalSelf = () => {
            if (cachedLocalSelf) return cachedLocalSelf;
            try {
                const raw = localStorage.getItem(SELF_CACHE_KEY);
                const d = raw ? JSON.parse(raw) : null;
                if (!d || typeof d !== "object") return (cachedLocalSelf = { handle: "", displayName: "", badges: [], decoration: null, nameplate: null, profileEffect: null, profileFrame: null, themeColors: null });
                const deco = d.decoration && d.decoration.asset ? { asset: String(d.decoration.asset), skuId: String(d.decoration.skuId || "0"), name: String(d.decoration.name || "") } : null;
                const np = d.nameplate && d.nameplate.asset ? { asset: String(d.nameplate.asset), skuId: String(d.nameplate.skuId || "0"), palette: String(d.nameplate.palette || "none"), label: String(d.nameplate.label || d.nameplate.name || "") } : null;
                const pe = d.profileEffect && d.profileEffect.skuId ? { skuId: String(d.profileEffect.skuId), id: String(d.profileEffect.id || d.profileEffect.skuId), name: String(d.profileEffect.name || "") } : null;
                const pf = d.profileFrame && (d.profileFrame.skuId || d.profileFrame.asset)
                    ? { asset: String(d.profileFrame.asset || ""), skuId: String(d.profileFrame.skuId || "0"), name: String(d.profileFrame.name || "") }
                    : null;
                const tc = Array.isArray(d.themeColors) && d.themeColors.length === 2 ? [Number(d.themeColors[0]) & 0xffffff, Number(d.themeColors[1]) & 0xffffff] : null;
                return (cachedLocalSelf = { handle: String(d.handle || ""), displayName: String(d.displayName || ""), badges: normBadges(d.badges), decoration: deco, nameplate: np, profileEffect: pe, profileFrame: pf, themeColors: tc });
            } catch { return (cachedLocalSelf = { handle: "", displayName: "", badges: [], decoration: null, nameplate: null, profileEffect: null, profileFrame: null, themeColors: null }); }
        };
        const writeLocalSelf = prof => {
            invalidateProfileCache();
            try {
                localStorage.setItem(SELF_CACHE_KEY, JSON.stringify({
                    handle: prof.handle || "",
                    displayName: prof.displayName || "",
                    badges: normBadges(prof.badges),
                    decoration: prof.decoration || null,
                    nameplate: prof.nameplate || null,
                    profileEffect: prof.profileEffect || null,
                    profileFrame: prof.profileFrame || null,
                    themeColors: Array.isArray(prof.themeColors) && prof.themeColors.length === 2 ? prof.themeColors : null
                }));
            } catch { }
            try { window.dispatchEvent(new CustomEvent("skycord-profile-updated")); } catch { }
        };

        const getAllProfiles = () => {
            const reg = (window.__skycordRanks && window.__skycordRanks.customProfiles) || {};
            const me = myId();
            if (cachedProfiles && cachedRegRef === reg && cachedMeId === me) return cachedProfiles;
            const out = Object.assign({}, reg);
            const loc = readLocalSelf();
            if (me) {
                const hasLocalExtras = loc.handle || loc.displayName || loc.badges.length || loc.decoration || loc.nameplate || loc.profileEffect || loc.profileFrame || loc.themeColors;
                if (!out[me] && hasLocalExtras) out[me] = loc;
                else if (out[me]) {
                    const merged = Object.assign({}, out[me]);
                    if (loc.displayName) merged.displayName = loc.displayName;
                    if (!merged.handle && loc.handle) merged.handle = loc.handle;
                    if ((!Array.isArray(merged.badges) || !merged.badges.length) && loc.badges.length) merged.badges = loc.badges;
                    if (!merged.decoration && loc.decoration) merged.decoration = loc.decoration;
                    if (!merged.nameplate && loc.nameplate) merged.nameplate = loc.nameplate;
                    if (!merged.profileEffect && loc.profileEffect) merged.profileEffect = loc.profileEffect;
                    if (!merged.profileFrame && loc.profileFrame) merged.profileFrame = loc.profileFrame;
                    if (!merged.themeColors && loc.themeColors) merged.themeColors = loc.themeColors;
                    out[me] = merged;
                }
            }
            cachedRegRef = reg;
            cachedMeId = me;
            cachedProfiles = out;
            return out;
        };

        const findLocalOwner = (handle, exceptId) => {
            const low = String(handle || "").trim().toLowerCase();
            if (!low) return null;
            for (const [id, p] of Object.entries(getAllProfiles())) {
                if (id !== exceptId && p && String(p.handle || "").toLowerCase() === low) return id;
            }
            return null;
        };

        const activeTimers = new Set();
        const trackTimeout = (fn, ms) => {
            const id = setTimeout(() => { activeTimers.delete(id); fn(); }, ms);
            activeTimers.add(id);
            return id;
        };
        const clearTrackedTimeout = id => {
            if (!id) return;
            clearTimeout(id);
            activeTimers.delete(id);
        };

        // ---------- IPC worker bridge (registered via api.on so hot-reloads never leak listeners) ----------
        api.on(window, "skycord-profile-save-res", e => {
            const d = e.detail || {};
            const fn = d.reqId && bcpSavePending.get(d.reqId);
            if (fn) { bcpSavePending.delete(d.reqId); fn(d); }
        });
        api.on(window, "skycord-handle-check-res", e => {
            const d = e.detail || {};
            const fn = d.reqId && bcpCheckPending.get(d.reqId);
            if (fn) { bcpCheckPending.delete(d.reqId); fn(d); }
        });

        const saveRemoteProfile = (handle, badges, extras = {}) => new Promise(resolve => {
            const uid = myId();
            if (!uid) { resolve({ ok: false, error: "Log into Discord first" }); return; }
            const cleanHandle = String(handle || "").trim().replace(/^@+/, "");
            const cleanBadges = normBadges(badges);
            const decoration = extras.decoration && extras.decoration.asset
                ? { asset: String(extras.decoration.asset).trim(), skuId: String(extras.decoration.skuId || "0").trim(), name: String(extras.decoration.name || "").trim().slice(0, 64) }
                : null;
            const nameplate = extras.nameplate && extras.nameplate.asset
                ? { asset: String(extras.nameplate.asset).trim(), skuId: String(extras.nameplate.skuId || "0").trim(), palette: String(extras.nameplate.palette || "none"), label: String(extras.nameplate.label || extras.nameplate.name || "").trim().slice(0, 64) }
                : null;
            const profileEffect = extras.profileEffect && extras.profileEffect.skuId
                ? { skuId: String(extras.profileEffect.skuId).trim(), id: String(extras.profileEffect.id || extras.profileEffect.skuId).trim(), name: String(extras.profileEffect.name || "").trim().slice(0, 64) }
                : null;
            const profileFrame = extras.profileFrame && (extras.profileFrame.skuId || extras.profileFrame.asset)
                ? (() => {
                    const pfSku = String(extras.profileFrame.skuId || "0").trim();
                    const rawAsset = String(extras.profileFrame.asset || "").trim();
                    const safeAsset = rawAsset || (pfSku && pfSku !== "0" ? ("frame_" + pfSku) : "");
                    return (safeAsset || (pfSku && pfSku !== "0"))
                        ? { asset: safeAsset, skuId: pfSku || "0", name: String(extras.profileFrame.name || "").trim().slice(0, 64) }
                        : null;
                })()
                : null;
            const themeColors = Array.isArray(extras.themeColors) && extras.themeColors.length === 2
                ? [Number(extras.themeColors[0]) & 0xffffff, Number(extras.themeColors[1]) & 0xffffff]
                : null;
            if (cleanHandle && (!HANDLE_RE.test(cleanHandle) || cleanHandle.includes(".."))) {
                resolve({ ok: false, error: "Username must be 1–24 chars (a-z, 0-9, _, .)" });
                return;
            }
            if (cleanHandle && findLocalOwner(cleanHandle, uid)) {
                resolve({ ok: false, error: 'Username "' + cleanHandle + '" is already taken.' });
                return;
            }
            let selfTag = "";
            try {
                const US = api.stores.get("UserStore");
                const cur = US && US.getCurrentUser && US.getCurrentUser();
                if (cur) {
                    const o = origUserMap.get(cur);
                    const rawU = (overrodeHandle.has(cur) && o ? o.username : cur.username) || "";
                    const rawD = String(cur.discriminator || "0");
                    selfTag = rawU ? (rawD && rawD !== "0" ? `${rawU}#${rawD}` : rawU) : "";
                }
            } catch { }
            const reqId = "ps_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
            const timer = trackTimeout(() => {
                if (bcpSavePending.has(reqId)) { bcpSavePending.delete(reqId); resolve({ ok: false, status: 0, error: "Server timeout — quit Discord completely (tray) & reopen to update loader.js" }); }
            }, 6000);
            bcpSavePending.set(reqId, res => { clearTrackedTimeout(timer); resolve(res); });
            api.command("bc:profile-save:" + JSON.stringify({
                reqId, userId: uid, handle: cleanHandle, discordTag: selfTag, badges: cleanBadges,
                decoration, nameplate, profileEffect, profileFrame, themeColors
            }));
        });

        const checkRemoteHandle = handle => new Promise(resolve => {
            const uid = myId() || "";
            const reqId = "hc_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
            const timer = trackTimeout(() => {
                if (bcpCheckPending.has(reqId)) { bcpCheckPending.delete(reqId); resolve({ ok: false, available: !findLocalOwner(handle, uid) }); }
            }, 4000);
            bcpCheckPending.set(reqId, res => { clearTrackedTimeout(timer); resolve(res); });
            api.command("bc:handle-check:" + JSON.stringify({ reqId, handle, userId: uid }));
        });

        // ---------- safe DOM text + badge rendering ----------
        const setSafeText = (el, nextText) => {
            let txtNode = null;
            for (const c of el.childNodes) {
                if (c.nodeType === 3 && c.nodeValue.trim().length) { txtNode = c; break; }
            }
            if (!txtNode) {
                if (el.children.length === 0) {
                    if (el.dataset.bcpOrig === undefined) el.dataset.bcpOrig = el.textContent;
                    if (el.textContent !== nextText) el.textContent = nextText;
                }
                return;
            }
            if (el.dataset.bcpOrig === undefined) el.dataset.bcpOrig = txtNode.nodeValue;
            if (txtNode.nodeValue !== nextText) txtNode.nodeValue = nextText;
        };

        const restoreSafeText = el => {
            if (el.dataset.bcpOrig === undefined) return;
            const orig = el.dataset.bcpOrig;
            delete el.dataset.bcpOrig;
            let txtNode = null;
            for (const c of el.childNodes) {
                if (c.nodeType === 3) { txtNode = c; break; }
            }
            if (txtNode) { if (txtNode.nodeValue !== orig) txtNode.nodeValue = orig; }
            else if (el.children.length === 0) el.textContent = orig;
        };

        const buildBadgeEl = (row, id) => {
            const info = BADGE_MAP.get(id);
            if (!info) return null;
            const tpl = [...row.children].find(c => !c.hasAttribute("data-bcp-badge") && !c.hasAttribute("data-bee") && c.querySelector && (c.matches("img") || c.querySelector("img")));
            let el, img;
            if (tpl) {
                el = tpl.cloneNode(true);
                el.removeAttribute("href");
                el.removeAttribute("id");
                el.querySelectorAll("[id]").forEach(n => n.removeAttribute("id"));
                img = el.matches("img") ? el : el.querySelector("img");
                img.removeAttribute("srcset");
            } else {
                el = h("div", { class: "bcp-badge-item" });
                img = document.createElement("img");
                el.append(img);
            }
            img.src = info.src || "";
            img.alt = info.name;
            img.draggable = false;
            img.style.objectFit = "contain";
            img.setAttribute("aria-label", info.name);
            el.setAttribute("data-bcp-badge", id);
            el.setAttribute("title", info.name);
            el.setAttribute("aria-label", info.name);
            el.style.cursor = "default";
            return el;
        };

        const PROF_SEL = [
            '[class*="user-profile-popout"]', '[class*="user-profile-modal"]', '[class*="user-profile-sidebar"]',
            '[class*="accountProfilePopout"]', '[class*="accountProfileCard"]',
            '[class*="userPopout"]', '[class*="userProfileOuter"]', '[class*="userProfileInner"]',
            '[class*="userProfileModal"]', '[class*="userProfileDialog"]',
            '[class*="profilePanel"]', '[class*="profileCard"]', '[class*="profileCustomization"]'
        ].join(", ");
        const ROW_SEL = '[class*="profileBadges"], [class*="userBadges"], [class*="badgeList"], [aria-label*="User Badges" i], [aria-label*="Badges" i], [aria-label*="Odznaki" i]';

        const profOwnerCache = new WeakMap();
        const profileOwnerId = prof => {
            const cached = profOwnerCache.get(prof);
            if (cached) return cached;
            let uid = ownerId(prof);
            if (!uid) {
                const probe = prof.querySelectorAll('[class*="userTagUsername_"], [class*="nickname_"], [class*="displayName_"], [class*="userText_"], [class*="tags_"], [class*="body_"], [class*="header_"], [class*="avatar_"]');
                for (let i = 0; i < probe.length && i < 8; i++) {
                    uid = ownerId(probe[i]);
                    if (uid) break;
                }
            }
            if (!uid) {
                const img = prof.querySelector('img[src*="/avatars/"], img[src*="/banners/"]');
                const m = img && /\/(?:avatars|banners)\/(\d{17,20})\//.exec(img.src || "");
                if (m && SNOW.test(m[1])) uid = m[1];
            }
            if (!uid && prof.matches && prof.matches('[class*="accountProfilePopout"], [class*="accountProfileCard"], [class*="profileCustomization"]')) {
                uid = myId();
            }
            if (uid) profOwnerCache.set(prof, uid);
            return uid || null;
        };

        const isValidBadgeRow = el => el && el.tagName !== "BUTTON" && !el.closest("button") && !el.hidden && el.style.display !== "none" && (el.children.length > 0 || el.isConnected);
        const findNativeBadgeRow = prof => {
            for (const cand of prof.querySelectorAll(ROW_SEL)) {
                if (isValidBadgeRow(cand)) return cand;
            }
            const badgeImg = prof.querySelector('img[class*="profileBadge"]');
            if (badgeImg) {
                const r = badgeImg.closest('[class*="profileBadges"], [class*="badgeList"], [class*="container_"]') || badgeImg.parentElement?.parentElement;
                if (r && prof.contains(r) && isValidBadgeRow(r)) return r;
            }
            return null;
        };

        const mountFallbackBadgeRow = prof => {
            const row = h("div", { class: "bcp-badges-row" });
            const start = prof.querySelector('[class*="pronouns_"], [class*="userTagUsername_"], [class*="userTagNoNickname_"], [class*="userTag_"], [class*="nickname_"]');
            if (start) {
                let cur = start;
                while (cur.parentElement && cur.parentElement !== prof) {
                    const cs = getComputedStyle(cur.parentElement);
                    const isVertical = (cs.display.includes("flex") && cs.flexDirection === "column")
                        || cs.display === "block"
                        || (cs.display.includes("grid") && !cs.gridAutoFlow.includes("column"));
                    if (isVertical) {
                        while (cur.nextElementSibling && /pronouns|tags|userTag|bc-rank-badge/i.test(cur.nextElementSibling.className || "")) {
                            cur = cur.nextElementSibling;
                        }
                        cur.insertAdjacentElement("afterend", row);
                        return row;
                    }
                    cur = cur.parentElement;
                }
            }
            const headerAnchor = prof.querySelector('[class*="userText_"], [class*="headerTop_"]');
            if (headerAnchor) {
                headerAnchor.append(row);
                return row;
            }
            return null;
        };

        const appendCustomBadges = (row, rawBadges) => {
            const wantBadges = normBadges(rawBadges);
            const nativeLabels = new Set();
            for (const c of row.children) {
                if (c.hasAttribute("data-bcp-badge") || c.hasAttribute("data-bee")) continue;
                const lbl = (c.getAttribute("aria-label") || c.getAttribute("title") || c.querySelector("img")?.alt || "").trim().toLowerCase();
                if (lbl) nativeLabels.add(lbl);
            }
            const filtered = wantBadges.filter(id => {
                const info = BADGE_MAP.get(id);
                return info && !nativeLabels.has(info.name.toLowerCase());
            });
            const sig = filtered.join(",");
            if (row.getAttribute("data-bcp-sig") === sig) return;
            row.setAttribute("data-bcp-sig", sig);
            for (const old of row.querySelectorAll("[data-bcp-badge]")) old.remove();
            for (const id of filtered) {
                const node = buildBadgeEl(row, id);
                if (node) row.append(node);
            }
        };

        const ensureProfileBadgeRow = (prof, rawBadges) => {
            const wantBadges = normBadges(rawBadges);
            let row = findNativeBadgeRow(prof);
            if (row) {
                for (const fb of prof.querySelectorAll(".bcp-badges-row")) fb.remove();
            } else if (!wantBadges.length) {
                for (const fb of prof.querySelectorAll(".bcp-badges-row")) fb.remove();
                return;
            } else {
                row = prof.querySelector(".bcp-badges-row") || mountFallbackBadgeRow(prof);
            }
            if (!row) return;
            appendCustomBadges(row, wantBadges);
            if (row.classList.contains("bcp-badges-row") && !row.children.length) row.remove();
        };

        // ---------- Discord decorations extractor & UserStore patch ----------
        let authToken = null;
        const captureHdr = h => {
            try {
                if (!h) return;
                let a = typeof h.get === "function" ? h.get("authorization") : null;
                if (!a && Array.isArray(h)) { const p = h.find(x => x && String(x[0]).toLowerCase() === "authorization"); a = p && p[1]; }
                if (!a && typeof h === "object") { for (const k of Object.keys(h)) if (k.toLowerCase() === "authorization") { a = h[k]; break; } }
                if (typeof a === "string" && a.length > 20 && !/^(bot|bearer)\s/i.test(a)) authToken = a;
            } catch { }
        };
        api.patch(window, "fetch", orig => function (input, init) {
            captureHdr(init && init.headers);
            return orig.call(this, input, init);
        });
        api.patch(XMLHttpRequest.prototype, "setRequestHeader", orig => function (k, v) {
            if (String(k).toLowerCase() === "authorization") captureHdr({ authorization: v });
            return orig.call(this, k, v);
        });

        const getToken = () => {
            if (authToken) return authToken;
            try {
                const AS = api.stores.get("AuthenticationStore");
                const t = AS && AS.getToken && AS.getToken();
                if (typeof t === "string" && t.length > 20) { authToken = t; return t; }
            } catch { }
            try {
                const raw = localStorage.getItem("token");
                if (raw) { const t = JSON.parse(raw); if (typeof t === "string" && t.length > 20) { authToken = t; return t; } }
            } catch { }
            return null;
        };

        const HYPESQUAD_HOUSES = [
            { id: 1, badgeId: "bravery", name: "Bravery", color: "#9c84ef", colorName: "Purple", flag: 1 << 6 },
            { id: 2, badgeId: "brilliance", name: "Brilliance", color: "#f47b67", colorName: "Orange", flag: 1 << 7 },
            { id: 3, badgeId: "balance", name: "Balance", color: "#45ddc0", colorName: "Green", flag: 1 << 8 }
        ];
        const HS_ALL_FLAGS = (1 << 6) | (1 << 7) | (1 << 8);
        const getDiscordRestApi = () => {
            try {
                return api.webpack.findByProps(['.set("X-Audit-Log-Reason",'], "patch", "post")
                    || api.webpack.findBy("rest-api", ['.set("X-Audit-Log-Reason",'], o => o && typeof o.post === "function" && typeof o.patch === "function")
                    || api.webpack.find(o => o && typeof o.get === "function" && typeof o.post === "function" && typeof o.patch === "function" && typeof o.del === "function");
            } catch { return null; }
        };
        const getCurrentHypeSquad = () => {
            try {
                const US = api.stores.get("UserStore") || api.webpack.findByProps(["getCurrentUser"], "getCurrentUser");
                const u = US && US.getCurrentUser && US.getCurrentUser();
                const f = ((u && u.publicFlags) || 0) | ((u && u.flags) || 0);
                const hit = HYPESQUAD_HOUSES.find(x => (f & x.flag) !== 0);
                return hit ? hit.id : 0;
            } catch { return 0; }
        };
        const setOfficialHypeSquad = async houseId => {
            const id = Number(houseId) || 0;
            const house = HYPESQUAD_HOUSES.find(x => x.id === id) || null;
            const RestAPI = getDiscordRestApi();
            let ok = false, errMsg = "";
            if (RestAPI) {
                try {
                    const res = house
                        ? await RestAPI.post({ url: "/hypesquad/online", body: { house_id: house.id } })
                        : await (RestAPI.del || RestAPI.delete)({ url: "/hypesquad/online" });
                    if (!res || res.ok !== false) ok = true;
                    else errMsg = (res.body && res.body.message) || ("HTTP " + res.status);
                } catch (e) {
                    errMsg = (e && e.body && e.body.message) || (e && e.message) || ("HTTP " + (e && e.status || "error"));
                }
            } else {
                const tok = getToken();
                if (!tok) return { ok: false, error: "Could not find Discord REST API or token." };
                try {
                    const res = await fetch("https://discord.com/api/v9/hypesquad/online", {
                        method: house ? "POST" : "DELETE",
                        headers: Object.assign({ Authorization: tok }, house ? { "Content-Type": "application/json" } : {}),
                        body: house ? JSON.stringify({ house_id: house.id }) : undefined
                    });
                    if (res.ok || res.status === 204) ok = true;
                    else {
                        try { const b = await res.json(); errMsg = b && b.message || ("HTTP " + res.status); }
                        catch { errMsg = "HTTP " + res.status; }
                    }
                } catch (e) {
                    errMsg = (e && e.message) || "Request failed";
                }
            }
            if (ok) {
                try {
                    const US = api.stores.get("UserStore") || api.webpack.findByProps(["getCurrentUser"], "getCurrentUser");
                    const u = US && US.getCurrentUser && US.getCurrentUser();
                    if (u) {
                        if (typeof u.publicFlags === "number") u.publicFlags = (u.publicFlags & ~HS_ALL_FLAGS) | (house ? house.flag : 0);
                        if (typeof u.flags === "number") u.flags = (u.flags & ~HS_ALL_FLAGS) | (house ? house.flag : 0);
                        if (typeof US.emitChange === "function") US.emitChange();
                    }
                } catch { }
                return { ok: true, houseId: house ? house.id : 0 };
            }
            return { ok: false, error: errMsg || "Failed to update HypeSquad House" };
        };

        let cachedCatalog = null;
        const emptyCat = () => ({ at: 0, decorations: [], effects: [], nameplates: [], frames: [] });
        const DECO_ASSET_RE = /^(?:a_)?[a-zA-Z0-9_-]{8,96}$/;
        const NP_ASSET_RE = /^[a-zA-Z0-9_./-]{4,128}$/;
        const SNOW_ID_RE = /^\d{15,22}$/;
        const isQuestAsset = s => /^quests\//i.test(String(s || "").trim());
        const isValidDecoItem = it => !!(it && typeof it.asset === "string" && DECO_ASSET_RE.test(it.asset));
        const isValidEffectItem = it => !!(it && SNOW_ID_RE.test(String(it.skuId || "")) && typeof it.thumbnail === "string" && /^https?:\/\//i.test(it.thumbnail));
        const isValidNpItem = it => !!(it && typeof it.asset === "string" && NP_ASSET_RE.test(it.asset) && it.asset.includes("/") && !it.asset.includes("..") && !isQuestAsset(it.asset));
        const isValidFrameItem = it => !!(it && SNOW_ID_RE.test(String(it.skuId || "")) && !isQuestAsset(it.asset) && ((Array.isArray(it.layerUrls) && it.layerUrls.length > 0) || (typeof it.thumbnail === "string" && /^https?:\/\//i.test(it.thumbnail)) || (typeof it.staticSrc === "string" && /^https?:\/\//i.test(it.staticSrc))));
        const prettyAssetName = asset => {
            const parts = String(asset || "").split("/").filter(Boolean);
            const last = parts[parts.length - 1] || "";
            return last.replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " ").replace(/\b\w/g, c => c.toUpperCase()).trim() || String(asset || "");
        };
        const loadCachedCatalog = () => {
            if (cachedCatalog) return cachedCatalog;
            try {
                const raw = localStorage.getItem(CAT_CACHE_KEY);
                const d = raw ? JSON.parse(raw) : null;
                if (d && Array.isArray(d.decorations)) {
                    cachedCatalog = {
                        at: Number(d.at || 0),
                        decorations: (d.decorations || []).filter(isValidDecoItem),
                        effects: (Array.isArray(d.effects) ? d.effects : []).filter(isValidEffectItem),
                        nameplates: (Array.isArray(d.nameplates) ? d.nameplates : []).filter(isValidNpItem),
                        frames: (Array.isArray(d.frames) ? d.frames : []).filter(isValidFrameItem)
                    };
                    return cachedCatalog;
                }
            } catch { }
            cachedCatalog = emptyCat();
            return cachedCatalog;
        };
        const saveCachedCatalog = cat => {
            cachedCatalog = {
                at: Date.now(),
                decorations: (cat.decorations || []).filter(isValidDecoItem),
                effects: (cat.effects || []).filter(isValidEffectItem),
                nameplates: (cat.nameplates || []).filter(isValidNpItem),
                frames: (cat.frames || []).filter(isValidFrameItem)
            };
            try { localStorage.setItem(CAT_CACHE_KEY, JSON.stringify(cachedCatalog)); } catch { }
        };

        const collectFrameLayerUrls = (layers, skuId) => {
            const statics = [];
            const anims = [];
            if (!Array.isArray(layers)) return { statics, anims };
            for (const l of layers) {
                if (!l) continue;
                if (typeof l === "object") {
                    const su = l.static_image_url || l.staticImageUrl || l.src || l.url || "";
                    const au = l.animated_image_url || l.animatedImageUrl || "";
                    const lid = l.id || l.asset_id || l.assetId;
                    if (typeof su === "string" && su) statics.push(absUrl(su));
                    else if (lid && skuId && SNOW_ID_RE.test(String(skuId))) {
                        statics.push(`https://cdn.discordapp.com/media/v1/collectibles-shop/${skuId}/${lid}/static`);
                    }
                    if (typeof au === "string" && au) anims.push(absUrl(au));
                    else if (lid && skuId && SNOW_ID_RE.test(String(skuId))) {
                        anims.push(`https://cdn.discordapp.com/media/v1/collectibles-shop/${skuId}/${lid}/animated`);
                    }
                } else if ((typeof l === "string" || typeof l === "number") && skuId && SNOW_ID_RE.test(String(skuId))) {
                    statics.push(`https://cdn.discordapp.com/media/v1/collectibles-shop/${skuId}/${l}/static`);
                    anims.push(`https://cdn.discordapp.com/media/v1/collectibles-shop/${skuId}/${l}/animated`);
                }
            }
            return { statics: [...new Set(statics)].slice(0, 6), anims: [...new Set(anims)].slice(0, 6) };
        };
        const frameAssetThumb = asset => {
            if (!asset || typeof asset !== "string" || isQuestAsset(asset)) return "";
            if (/^https?:\/\//i.test(asset)) return asset;
            if (/\.(png|webp|gif|apng|jpg|jpeg)(\?|$)/i.test(asset)) return absUrl(asset);
            if (/profile[_-]?frame/i.test(asset)) return `https://cdn.discordapp.com/assets/collectibles/${npBase(asset)}static.png`;
            return "";
        };
        const hasOrbPricing = node => {
            if (!node || typeof node !== "object") return false;
            if (Array.isArray(node.products) || Array.isArray(node.collections) || Array.isArray(node.categories)) return false;
            if (node.is_orb_exclusive || node.isOrbExclusive || node.orb_exclusive || node.virtual_currency_only) return true;
            if (node.orbs_price != null && Number(node.orbs_price) > 0) return true;
            try {
                const prices = node.prices || node.price;
                if (prices && typeof prices === "object" && !Array.isArray(prices)) {
                    const keys = Object.keys(prices);
                    if (keys.some(k => /orb|virtual_currency/i.test(k))) return true;
                    const s = JSON.stringify(prices);
                    if (s.length < 1500 && /discord_orb|virtual_currency/i.test(s)) return true;
                }
            } catch { }
            return false;
        };
        const collectIntoCatalog = (root, maps, defaultCat, resolvedSkus) => {
            const seen = new Set();
            const walk = (node, catName, prodName, skuHint, isOrbHint, depth) => {
                if (!node || depth > 16 || typeof node !== "object" || node.nodeType) return;
                if (seen.has(node)) return;
                seen.add(node);

                if (node instanceof Map || node instanceof Set) {
                    for (const v of node.values()) walk(v, catName, prodName, skuHint, isOrbHint, depth + 1);
                    return;
                }
                if (Array.isArray(node)) {
                    for (const v of node) walk(v, catName, prodName, skuHint, isOrbHint, depth + 1);
                    return;
                }

                // Skip pure pricing/currency objects (they often have numeric `type: 2` which is NOT a nameplate!)
                if (node.currency !== undefined && node.amount !== undefined && !node.sku_id && !node.skuId && !node.asset) return;

                // Unpack published-listings wrapper
                if (node.sku && typeof node.sku === "object") {
                    walk(node.sku, catName, node.name || prodName, node.sku_id || skuHint, isOrbHint || hasOrbPricing(node), depth + 1);
                }

                const isContainer = Array.isArray(node.products) || Array.isArray(node.items) || Array.isArray(node.bundled_products) || Array.isArray(node.categories) || Array.isArray(node.collections);
                const isOrb = isOrbHint || hasOrbPricing(node) || /\borb(s)?\b/i.test(String(catName || ""));
                const nextCat = (typeof node.category_name === "string" && node.category_name)
                    || ((Array.isArray(node.products) || Array.isArray(node.collections) || node.store_listing_id) && typeof node.name === "string" && !node.sku_id && !node.skuId ? node.name : null)
                    || catName;
                const ownProdName = (node.sku_id || node.skuId) && typeof (node.name || node.title) === "string"
                    ? (node.name || node.title) : "";
                const nextProd = ownProdName || prodName;
                const ownSku = (node.sku_id && SNOW_ID_RE.test(String(node.sku_id))) ? String(node.sku_id)
                    : ((node.skuId && SNOW_ID_RE.test(String(node.skuId))) ? String(node.skuId) : "");
                const nextSku = ownSku || skuHint || "";

                // Extract Discord storefront tenant_metadata.collectibles (.item) if present
                const tmCol = node.tenant_metadata && node.tenant_metadata.collectibles && typeof node.tenant_metadata.collectibles === "object"
                    ? node.tenant_metadata.collectibles : null;
                const tmItem = tmCol && tmCol.item && typeof tmCol.item === "object" ? tmCol.item : null;

                // Direct user avatarDecorationData
                if (node.avatarDecorationData && typeof node.avatarDecorationData === "object") {
                    const ad = node.avatarDecorationData;
                    if (typeof ad.asset === "string" && DECO_ASSET_RE.test(ad.asset) && !maps.decorations.has(ad.asset)) {
                        maps.decorations.set(ad.asset, {
                            asset: ad.asset,
                            skuId: String(ad.skuId || ad.sku_id || "0"),
                            name: String(node.globalName || node.username ? `${node.globalName || node.username}'s Decoration` : ad.asset),
                            category: "In Discord",
                            isOrb: false
                        });
                    }
                }
                // Direct user collectibles.nameplate
                if (node.collectibles && node.collectibles.nameplate && typeof node.collectibles.nameplate === "object") {
                    const np = node.collectibles.nameplate;
                    if (typeof np.asset === "string" && NP_ASSET_RE.test(np.asset) && np.asset.includes("/") && !np.asset.includes("..") && !isQuestAsset(np.asset) && !maps.nameplates.has(np.asset)) {
                        maps.nameplates.set(np.asset, {
                            asset: np.asset,
                            skuId: String(np.skuId || np.sku_id || "0"),
                            palette: String(np.palette || "none"),
                            name: String(np.label || prettyAssetName(np.asset)).slice(0, 64),
                            staticUrl: npStaticUrl(np.asset),
                            videoUrl: npWebmUrl(np.asset),
                            category: "In Discord",
                            isOrb: false
                        });
                    }
                }
                // Direct user/profile profileFrame (only if it has real previewable layers/images)
                const directPf = (node.profileFrame && typeof node.profileFrame === "object" && node.profileFrame)
                    || (node.profile_frame && typeof node.profile_frame === "object" && node.profile_frame)
                    || (node.collectibles && node.collectibles.profileFrame && typeof node.collectibles.profileFrame === "object" && node.collectibles.profileFrame);
                if (directPf) {
                    const pfSku = String(directPf.skuId || directPf.sku_id || directPf.id || "");
                    const pfAsset = typeof directPf.asset === "string" && NP_ASSET_RE.test(directPf.asset) && !directPf.asset.includes("..") && !isQuestAsset(directPf.asset) ? directPf.asset : "";
                    if (SNOW_ID_RE.test(pfSku)) {
                        const lUrls = collectFrameLayerUrls(directPf.layers, pfSku);
                        const staticUrl = absUrl(directPf.static_image_url || directPf.staticImageUrl || directPf.reducedMotionSrc || directPf.thumbnailPreviewSrc || lUrls.statics[0] || frameAssetThumb(pfAsset));
                        const animUrl = absUrl(directPf.animated_image_url || directPf.animatedImageUrl || directPf.thumbnailPreviewSrc || lUrls.anims[0] || staticUrl);
                        if ((lUrls.statics.length || /^https?:\/\//i.test(staticUrl) || /^https?:\/\//i.test(animUrl)) && !maps.frames.has(pfSku)) {
                            if (Array.isArray(directPf.layers) && directPf.layers.length) {
                                frameConfigMap.set(pfSku, Object.assign({ skuId: pfSku, sku_id: pfSku }, directPf));
                            }
                            maps.frames.set(pfSku, {
                                key: pfSku,
                                asset: pfAsset,
                                skuId: pfSku,
                                name: String(directPf.label || directPf.name || directPf.title || (node.globalName || node.username ? `${node.globalName || node.username}'s Frame` : `Frame ${pfSku}`)).slice(0, 64),
                                thumbnail: animUrl || staticUrl,
                                staticSrc: staticUrl || animUrl,
                                layerUrls: lUrls.statics,
                                animLayerUrls: lUrls.anims,
                                category: "In Discord",
                                isOrb: false
                            });
                        }
                    }
                }

                // Only parse leaf collectible nodes (skip product/category/bundle containers to avoid broken duplicates!)
                const hasTmCol = !!(tmCol && (tmCol.type !== undefined || (tmItem && tmItem.type !== undefined)));
                if (!isContainer || hasTmCol) {
                    const cType = (tmCol && tmCol.type !== undefined) ? tmCol.type
                        : (tmItem && tmItem.type !== undefined) ? tmItem.type
                        : (!isContainer ? (node.type !== undefined ? node.type : (node.collectible_type !== undefined ? node.collectible_type : node.collectibleType)) : undefined);

                    const srcObj = tmItem || tmCol || node;
                    const cfgObj = (srcObj.config && typeof srcObj.config === "object") ? srcObj.config : ((node.config && typeof node.config === "object") ? node.config : null);
                    const resolvedSku = SNOW_ID_RE.test(nextSku) ? nextSku
                        : (srcObj.sku_id && SNOW_ID_RE.test(String(srcObj.sku_id)) ? String(srcObj.sku_id)
                            : (srcObj.skuId && SNOW_ID_RE.test(String(srcObj.skuId)) ? String(srcObj.skuId)
                                : (node.id && SNOW_ID_RE.test(String(node.id)) ? String(node.id) : "")));
                    if (resolvedSkus && resolvedSku && cType !== undefined) resolvedSkus.add(resolvedSku);

                    const rawAsset = (typeof srcObj.asset === "string" && srcObj.asset) || (typeof node.asset === "string" && node.asset) || "";
                    const layersArr = srcObj.layers || node.layers || (cfgObj && cfgObj.layers) || null;
                    const hasFrameLayout = Array.isArray(layersArr) && layersArr.length > 0 && (
                        srcObj.overflow_top !== undefined || srcObj.overflowTop !== undefined || srcObj.inner_width !== undefined || srcObj.innerWidth !== undefined
                        || node.overflow_top !== undefined || node.overflowTop !== undefined || node.inner_width !== undefined || node.innerWidth !== undefined
                        || (cfgObj && (cfgObj.overflow_top !== undefined || cfgObj.overflowTop !== undefined || cfgObj.inner_width !== undefined || cfgObj.innerWidth !== undefined))
                        || cType === 3
                    );
                    const isFrameAsset = !!rawAsset && !isQuestAsset(rawAsset) && /profile[_-]?frame/i.test(rawAsset) && NP_ASSET_RE.test(rawAsset) && !rawAsset.includes("..");
                    const isExplicitFrame = cType === 3 && !isQuestAsset(rawAsset) && (hasTmCol || hasFrameLayout || isFrameAsset || !!(srcObj.static_image_url || srcObj.animated_image_url || node.static_image_url || node.animated_image_url || srcObj.thumbnailPreviewSrc || node.thumbnailPreviewSrc));

                    // Type 3: Profile Frame (must have real snowflake skuId + at least one real preview URL)
                    if ((isExplicitFrame || hasFrameLayout || isFrameAsset) && SNOW_ID_RE.test(resolvedSku)) {
                        const pfSku = resolvedSku;
                        const pfAsset = rawAsset && NP_ASSET_RE.test(rawAsset) && !rawAsset.includes("..") && !isQuestAsset(rawAsset) ? rawAsset : "";
                        const lUrls = collectFrameLayerUrls(layersArr, pfSku);
                        const explicitStatic = absUrl(
                            srcObj.static_image_url || srcObj.staticImageUrl || node.static_image_url || node.staticImageUrl
                            || (cfgObj && (cfgObj.static_image_url || cfgObj.staticImageUrl))
                            || srcObj.reducedMotionSrc || srcObj.reduced_motion_src || srcObj.staticFrameSrc || srcObj.static_frame_src
                            || node.reducedMotionSrc || node.reduced_motion_src || node.staticFrameSrc || node.static_frame_src
                            || srcObj.thumbnailPreviewSrc || srcObj.thumbnail_preview_src || node.thumbnailPreviewSrc || node.thumbnail_preview_src
                            || srcObj.popout_asset || node.popout_asset || srcObj.asset_url || node.asset_url
                            || (cfgObj && (cfgObj.thumbnailPreviewSrc || cfgObj.thumbnail_preview_src))
                            || frameAssetThumb(pfAsset)
                        );
                        const explicitAnim = absUrl(
                            srcObj.animated_image_url || srcObj.animatedImageUrl || node.animated_image_url || node.animatedImageUrl
                            || (cfgObj && (cfgObj.animated_image_url || cfgObj.animatedImageUrl))
                            || srcObj.thumbnailPreviewSrc || srcObj.thumbnail_preview_src || node.thumbnailPreviewSrc || node.thumbnail_preview_src
                            || ""
                        );
                        const staticUrl = explicitStatic || lUrls.statics[0] || "";
                        const animUrl = explicitAnim || lUrls.anims[0] || staticUrl;
                        const prev = maps.frames.get(pfSku);
                        const bestLayers = lUrls.statics.length ? lUrls.statics : ((prev && prev.layerUrls) || []);
                        const bestAnimLayers = lUrls.anims.length ? lUrls.anims : ((prev && prev.animLayerUrls) || []);
                        const bestThumb = animUrl || staticUrl || (prev && prev.thumbnail) || "";
                        const bestStatic = staticUrl || animUrl || (prev && prev.staticSrc) || bestThumb;
                        if (bestLayers.length || /^https?:\/\//i.test(bestThumb) || /^https?:\/\//i.test(bestStatic)) {
                            if (Array.isArray(layersArr) && layersArr.length) {
                                frameConfigMap.set(pfSku, Object.assign({ skuId: pfSku, sku_id: pfSku }, cfgObj || srcObj, { layers: layersArr }));
                            }
                            const niceProd = prodName || ownProdName || node.title || srcObj.title || "";
                            const fallbackLbl = srcObj.label || (cfgObj && cfgObj.label) || "";
                            const nm = String(niceProd || (prev && prev.name) || fallbackLbl || `Frame ${pfSku}`).slice(0, 64);
                            const catLbl = String(nextCat || defaultCat || "Shop").slice(0, 40);
                            const bestCat = (!prev || /^(In Discord|Profile Frames|Shop|Exclusive \/ Unlisted)$/.test(prev.category)) ? catLbl : prev.category;
                            maps.frames.set(pfSku, {
                                key: pfSku,
                                asset: pfAsset || (prev && prev.asset) || "",
                                skuId: pfSku,
                                name: nm,
                                thumbnail: bestThumb,
                                staticSrc: bestStatic,
                                layerUrls: bestLayers,
                                animLayerUrls: bestAnimLayers,
                                category: bestCat,
                                isOrb: !!(isOrb || (prev && prev.isOrb))
                            });
                        }
                    }

                    // Type 1: Profile Effect (must have real snowflake skuId + real https preview URL)
                    const effArr = srcObj.effects || node.effects || (cfgObj && cfgObj.effects) || null;
                    if (!isExplicitFrame && !hasFrameLayout && !isFrameAsset
                        && (cType === 1 || Array.isArray(effArr) || typeof srcObj.thumbnailPreviewSrc === "string" || typeof srcObj.thumbnail_preview_src === "string" || typeof node.thumbnailPreviewSrc === "string" || typeof node.thumbnail_preview_src === "string")) {
                        const thumb = absUrl(
                            srcObj.thumbnailPreviewSrc || srcObj.thumbnail_preview_src || node.thumbnailPreviewSrc || node.thumbnail_preview_src
                            || srcObj.reducedMotionSrc || srcObj.reduced_motion_src || node.reducedMotionSrc || node.reduced_motion_src
                            || srcObj.staticFrameSrc || srcObj.static_frame_src || node.staticFrameSrc || node.static_frame_src
                            || (Array.isArray(effArr) && effArr[0] && effArr[0].src) || ""
                        );
                        const effSku = resolvedSku;
                        if (SNOW_ID_RE.test(effSku) && (/^https?:\/\//i.test(thumb) || (maps.effects.has(effSku)))) {
                            const prev = maps.effects.get(effSku);
                            const niceProd = node.title || srcObj.title || prodName || ownProdName || srcObj.label || "";
                            const nm = String(niceProd || (prev && prev.name) || srcObj.description || `Effect ${effSku}`).slice(0, 64);
                            const catLbl = String(nextCat || defaultCat || "Shop").slice(0, 40);
                            const bestThumb = (/^https?:\/\//i.test(thumb) ? thumb : "") || (prev && prev.thumbnail) || "";
                            const bestStatic = absUrl(srcObj.staticFrameSrc || srcObj.static_frame_src || node.staticFrameSrc || node.static_frame_src || srcObj.reducedMotionSrc || srcObj.reduced_motion_src || node.reducedMotionSrc || node.reduced_motion_src || "") || (prev && prev.staticSrc) || bestThumb;
                            const bestCat = (!prev || /^(Profile Effects|Shop|Exclusive \/ Unlisted)$/.test(prev.category)) ? catLbl : prev.category;
                            if (/^https?:\/\//i.test(bestThumb)) {
                                if (Array.isArray(effArr) && effArr.length) {
                                    effectConfigMap.set(effSku, {
                                        id: String(srcObj.id || node.id || effSku),
                                        skuId: effSku,
                                        sku_id: effSku,
                                        type: 1,
                                        title: nm,
                                        description: String(srcObj.description || node.description || ""),
                                        accessibilityLabel: String(srcObj.accessibilityLabel || srcObj.label || nm),
                                        animationType: srcObj.animationType || node.animationType || 2,
                                        staticFrameSrc: bestStatic,
                                        thumbnailPreviewSrc: bestThumb,
                                        reducedMotionSrc: bestStatic,
                                        effects: effArr
                                    });
                                }
                                maps.effects.set(effSku, {
                                    skuId: effSku,
                                    id: String(srcObj.id || node.id || (prev && prev.id) || effSku),
                                    name: nm,
                                    thumbnail: bestThumb,
                                    staticSrc: bestStatic,
                                    category: bestCat,
                                    isOrb: !!(isOrb || (prev && prev.isOrb))
                                });
                            }
                        }
                    }

                    // Type 2: Nameplate (MUST have a real Discord asset path with `/` — never fake `type: 2` price/bundle objects!)
                    const validNpAsset = !!rawAsset && NP_ASSET_RE.test(rawAsset) && rawAsset.includes("/") && !rawAsset.includes("..") && !isQuestAsset(rawAsset)
                        && (/nameplate/i.test(rawAsset) || (cType === 2 && (hasTmCol || srcObj.palette !== undefined || srcObj.label !== undefined || node.palette !== undefined)));
                    if (validNpAsset) {
                        const prev = maps.nameplates.get(rawAsset);
                        const niceName = prodName || ownProdName || node.title || srcObj.name || srcObj.label || prettyAssetName(rawAsset);
                        const nm = String((niceName && !/^Exclusive \/ Unlisted$/i.test(niceName)) ? niceName : prettyAssetName(rawAsset)).slice(0, 64);
                        const catLbl = String(nextCat || defaultCat || "Shop").slice(0, 40);
                        const bestCat = (!prev || /^(In Discord|Shop|Exclusive \/ Unlisted)$/.test(prev.category)) ? catLbl : prev.category;
                        maps.nameplates.set(rawAsset, {
                            asset: rawAsset,
                            skuId: resolvedSku || (prev ? prev.skuId : "0"),
                            palette: String(srcObj.palette || node.palette || (prev && prev.palette) || "none"),
                            name: (prev && prev.name && prev.name !== prettyAssetName(rawAsset) && nm === prettyAssetName(rawAsset)) ? prev.name : nm,
                            staticUrl: npStaticUrl(rawAsset),
                            videoUrl: npWebmUrl(rawAsset),
                            category: bestCat,
                            isOrb: !!(isOrb || (prev && prev.isOrb))
                        });
                    }

                    // Type 0: Avatar Decoration (must have real single-segment asset hash matching DECO_ASSET_RE)
                    const isExplicitDeco = cType === 0;
                    const isImplicitDeco = cType === undefined && !isFrameAsset && !hasFrameLayout && !!rawAsset && typeof (srcObj.label || node.label) === "string" && !effArr && !(srcObj.palette || node.palette) && !rawAsset.includes("/");
                    if ((isExplicitDeco || isImplicitDeco) && rawAsset && DECO_ASSET_RE.test(rawAsset)) {
                        const niceName = prodName || ownProdName || node.title || srcObj.name || srcObj.label || rawAsset;
                        const name = String((niceName && !/^Exclusive \/ Unlisted$/i.test(niceName)) ? niceName : (srcObj.label || rawAsset)).slice(0, 64);
                        const prev = maps.decorations.get(rawAsset);
                        const catLbl = String(nextCat || defaultCat || "Shop").slice(0, 40);
                        const bestCat = (!prev || /^(In Discord|Shop|Exclusive \/ Unlisted)$/.test(prev.category)) ? catLbl : prev.category;
                        maps.decorations.set(rawAsset, {
                            asset: rawAsset,
                            skuId: resolvedSku || (prev ? prev.skuId : "0"),
                            name: (prev && prev.name && prev.name !== rawAsset && name === rawAsset) ? prev.name : name,
                            category: bestCat,
                            isOrb: !!(isOrb || (prev && prev.isOrb))
                        });
                    }
                }

                for (const k of Object.keys(node)) {
                    if (k === "parent" || k === "_dispatcher" || k === "sku") continue;
                    let v; try { v = node[k]; } catch { continue; }
                    if (v && typeof v === "object") walk(v, nextCat, nextProd, nextSku, isOrb, depth + 1);
                }
            };
            walk(root, defaultCat || "Shop", "", "", /\borb(s)?\b/i.test(String(defaultCat || "")), 0);
        };

        const harvestLocalCollectibles = (maps, resolvedSkus) => {
            try {
                for (const sn of api.stores.names()) {
                    if (/collectible|shop|decor|storefront|purchase|effect|nameplate|frame|sku|catalog|quest|orb/i.test(sn)) {
                        const st = api.stores.get(sn);
                        if (!st) continue;
                        const defCat = /orb/i.test(sn) ? "Orbs Exclusives" : (/quest/i.test(sn) ? "Exclusive / Quest" : (/frame/i.test(sn) ? "Profile Frames" : (/effect/i.test(sn) ? "Profile Effects" : "Shop")));
                        try { collectIntoCatalog(st, maps, defCat, resolvedSkus); } catch { }
                        for (const fn of ["getCategories", "getAllCategories", "getProducts", "getAllProducts", "getProductsBySkuId", "getProfileEffects", "getProfileFrames", "getFrames", "getAvatarDecorations", "getNameplates", "getAll", "getQuests"]) {
                            try { if (typeof st[fn] === "function") collectIntoCatalog(st[fn](), maps, /frame/i.test(fn) ? "Profile Frames" : (/effect/i.test(fn) ? "Profile Effects" : defCat), resolvedSkus); } catch { }
                        }
                    }
                }
            } catch { }
            try {
                const US = api.stores.get("UserStore");
                const UPS = api.stores.get("UserProfileStore");
                const users = US && US.getUsers && US.getUsers();
                if (users && typeof users === "object") {
                    const list = Object.values(users);
                    collectIntoCatalog(list, maps, "In Discord", resolvedSkus);
                    if (UPS && typeof UPS.getUserProfile === "function") {
                        for (const u of list) {
                            if (!u || !u.id) continue;
                            try {
                                const pr = UPS.getUserProfile(u.id);
                                if (pr) collectIntoCatalog(pr, maps, "In Discord", resolvedSkus);
                            } catch { }
                        }
                    }
                }
            } catch { }
        };

        let catFetchInFlight = null;
        const DISCORD_SHOP_APP_ID = "1096190356233670716";
        const sleepMs = ms => new Promise(r => setTimeout(r, ms));
        const extractDiscordCollectibles = async (force = false, onProgress = null) => {
            const cached = loadCachedCatalog();
            const maps = { decorations: new Map(), effects: new Map(), nameplates: new Map(), frames: new Map() };
            const resolvedSkus = new Set();
            for (const it of cached.decorations) if (isValidDecoItem(it)) { maps.decorations.set(it.asset, it); if (it.skuId && it.skuId !== "0") resolvedSkus.add(String(it.skuId)); }
            for (const it of cached.effects) if (isValidEffectItem(it)) { maps.effects.set(it.skuId, it); resolvedSkus.add(String(it.skuId)); }
            for (const it of cached.nameplates) {
                if (isValidNpItem(it)) { maps.nameplates.set(it.asset, it); if (it.skuId && it.skuId !== "0") resolvedSkus.add(String(it.skuId)); }
            }
            for (const it of cached.frames) {
                if (isValidFrameItem(it)) { maps.frames.set(it.skuId, Object.assign({ key: it.skuId }, it)); resolvedSkus.add(String(it.skuId)); }
            }
            harvestLocalCollectibles(maps, resolvedSkus);

            const stale = !cached.at || Date.now() - cached.at > 6 * 3600 * 1000
                || maps.decorations.size < 20 || maps.effects.size === 0 || maps.nameplates.size === 0 || maps.frames.size === 0;
            if (!force && !stale) {
                const out = {
                    decorations: [...maps.decorations.values()],
                    effects: [...maps.effects.values()],
                    nameplates: [...maps.nameplates.values()],
                    frames: [...maps.frames.values()]
                };
                if (out.decorations.length > cached.decorations.length || out.nameplates.length > cached.nameplates.length || out.effects.length > cached.effects.length || out.frames.length > cached.frames.length) {
                    saveCachedCatalog(out);
                }
                return out;
            }
            if (catFetchInFlight) return catFetchInFlight;

            const emitProg = msg => {
                if (typeof onProgress === "function") {
                    try {
                        onProgress(msg, {
                            decorations: [...maps.decorations.values()],
                            effects: [...maps.effects.values()],
                            nameplates: [...maps.nameplates.values()],
                            frames: [...maps.frames.values()]
                        });
                    } catch { }
                }
            };

            catFetchInFlight = (async () => {
                let RestAPI = null;
                try {
                    RestAPI = api.webpack.find(o => o && typeof o.get === "function" && typeof o.post === "function" && typeof o.patch === "function" && typeof o.del === "function");
                } catch { }
                const tok = getToken();
                const fetchEp = async (path, query) => {
                    if (RestAPI && !path.includes("?")) {
                        try {
                            const r = await RestAPI.get({ url: path, query });
                            if (r && (r.body || r.text)) return r.body || JSON.parse(r.text);
                        } catch { }
                    }
                    if (tok) {
                        try {
                            const qs = query ? ((path.includes("?") ? "&" : "?") + new URLSearchParams(query).toString()) : "";
                            const url = "https://discord.com/api/v9" + path + qs;
                            let r = await fetch(url, { headers: { Authorization: tok } });
                            if (r.status === 429) {
                                let waitMs = 900;
                                try { const body = await r.json(); if (body && body.retry_after) waitMs = Math.min(3000, Math.ceil(Number(body.retry_after) * 1000) + 120); } catch { }
                                await sleepMs(waitMs);
                                r = await fetch(url, { headers: { Authorization: tok } });
                            }
                            if (r.ok) return await r.json();
                        } catch { }
                    }
                    if (RestAPI && path.includes("?")) {
                        try {
                            const r = await RestAPI.get({ url: path });
                            if (r && (r.body || r.text)) return r.body || JSON.parse(r.text);
                        } catch { }
                    }
                    return null;
                };

                // Phase 1: Core Shop, Orbs Shop, Quests, Profile Effects, Profile Frames & Purchases
                emitProg("Scanning Discord Shop, Orbs Exclusives & Quests...");
                const phase1 = [
                    ["Shop", fetchEp("/collectibles-categories", { include_bundles: "true", include_dynamic_blocks: "true", variants_return_style: "2" })],
                    ["Exclusive / Unlisted", fetchEp("/collectibles-categories", { include_bundles: "true", include_unpublished: "true", include_dynamic_blocks: "true", variants_return_style: "2" })],
                    ["Shop", fetchEp("/collectibles-categories/v2", { include_bundles: "true", variants_return_style: "2", skip_num_categories: "0" })],
                    ["Shop", fetchEp("/collectibles-shop", { tab: "home", include_bundles: "true", include_dynamic_blocks: "true", variants_return_style: "2", skip_num_categories: "0" })],
                    ["Orbs Exclusives", fetchEp("/collectibles-shop", { tab: "orbs", include_bundles: "true", include_dynamic_blocks: "true", variants_return_style: "2", skip_num_categories: "0" })],
                    ["Orbs Exclusives", fetchEp("/collectibles-shop", { tab: "orbs_exclusives", include_bundles: "true", include_dynamic_blocks: "true", variants_return_style: "2" })],
                    ["Shop", fetchEp("/users/@me/collectibles-marketing", { platform: "0" })],
                    ["Profile Effects", fetchEp("/user-profile-effects", null)],
                    ["Profile Frames", fetchEp("/user-profile-frames", null)],
                    ["Exclusive / Quest", fetchEp("/quests/@me", null)],
                    ["Owned", fetchEp("/users/@me/collectibles-purchases", null)]
                ];
                const p1Res = await Promise.all(phase1.map(x => x[1]));
                for (let i = 0; i < p1Res.length; i++) {
                    if (p1Res[i]) collectIntoCatalog(p1Res[i], maps, phase1[i][0], resolvedSkus);
                }
                emitProg(`Phase 1 done (${maps.decorations.size} decos, ${maps.effects.size} effects, ${maps.nameplates.size} nameplates, ${maps.frames.size} frames) — scanning Storefront Collections...`);

                // Phase 2: Paginated Storefront Collections (gets all bundles, Profile Frames, Orbs collections & variants)
                for (const includeUnpub of ["true", "false"]) {
                    let offset = 0;
                    const limit = 25;
                    let gotAny = false;
                    for (let page = 0; page < 18; page++) {
                        const res = await fetchEp("/storefront/collections/applications", {
                            application_id: DISCORD_SHOP_APP_ID,
                            use_shop_ordering: "true",
                            offset: String(offset),
                            limit: String(limit),
                            include_pricing: "true",
                            with_bundled_skus: "true",
                            include_google_sku_ids: "false",
                            include_unpublished_products: includeUnpub,
                            include_unpublished_collections: includeUnpub,
                            ignore_cache: "false"
                        });
                        const cols = res && Array.isArray(res.collections) ? res.collections : [];
                        if (!cols.length) break;
                        gotAny = true;
                        collectIntoCatalog(res, maps, includeUnpub === "true" ? "Exclusive / Unlisted" : "Shop", resolvedSkus);
                        offset += cols.length;
                        if (res.total && offset >= res.total) break;
                        if (cols.length < limit) break;
                        await sleepMs(110);
                    }
                    if (gotAny) break;
                }
                emitProg(`Storefront done (${maps.decorations.size} decos, ${maps.effects.size} effects, ${maps.nameplates.size} nameplates, ${maps.frames.size} frames) — scanning Shop Search & Exclusive SKUs...`);

                // Phase 3: Paginated /shop/search across ALL collectible types (including retired/unlisted/exclusive & Orbs)
                const missingSkus = [];
                const seenSearchSkus = new Set();
                const searchTypes = ["AVATAR_DECORATION", "NAMEPLATE", "PROFILE_EFFECT", "PROFILE_FRAME", "BUNDLE"];
                const typeParams = searchTypes.map(t => "item_types=" + t).join("&");
                for (const pubOnly of ["false", "true"]) {
                    let offset = 0;
                    const limit = 50;
                    let gotAny = false;
                    for (let page = 0; page < 45; page++) {
                        const res = await fetchEp(`/shop/search?${typeParams}&offset=${offset}&limit=${limit}&sort_type=popularity&sort_direction=desc&published_collections_only=${pubOnly}`, null);
                        const skus = res && Array.isArray(res.skus) ? res.skus : [];
                        if (!skus.length) break;
                        gotAny = true;
                        for (const s of skus) {
                            if (s && typeof s === "object") {
                                collectIntoCatalog(s, maps, pubOnly === "false" ? "Exclusive / Unlisted" : "Shop", resolvedSkus);
                            } else if (typeof s === "string" && /^\d+$/.test(s)) {
                                if (!resolvedSkus.has(s) && !seenSearchSkus.has(s)) {
                                    seenSearchSkus.add(s);
                                    missingSkus.push(s);
                                }
                            }
                        }
                        offset += skus.length;
                        const pag = res.pagination || {};
                        if (pag.has_more === false) break;
                        if (pag.total > 0 && offset >= pag.total) break;
                        if (skus.length < limit) break;
                        await sleepMs(90);
                    }
                    if (gotAny && pubOnly === "false") break;
                }

                // Phase 4: Batch-resolve remaining exclusive / retired / unlisted SKUs (30 per request)
                if (missingSkus.length) {
                    const BATCH = 30;
                    const totalBatches = Math.ceil(missingSkus.length / BATCH);
                    emitProg(`Resolving ${missingSkus.length} extra exclusive / retired / Orb SKUs (${totalBatches} batches)...`);
                    for (let b = 0; b < missingSkus.length; b += BATCH) {
                        const chunk = missingSkus.slice(b, b + BATCH);
                        const skuParams = chunk.map(s => "sku_ids=" + s).join("&");
                        const res = await fetchEp(`/storefront/products/skus?${skuParams}&with_bundled_skus=true&include_google_sku_ids=false&ignore_cache=false`, null);
                        if (res) collectIntoCatalog(res, maps, "Exclusive / Unlisted", resolvedSkus);
                        if ((b / BATCH) % 4 === 3) {
                            emitProg(`Resolved ${Math.min(b + BATCH, missingSkus.length)}/${missingSkus.length} extra SKUs (${maps.decorations.size} decos, ${maps.effects.size} effects, ${maps.nameplates.size} nameplates, ${maps.frames.size} frames)...`);
                        }
                        await sleepMs(130);
                    }
                }

                harvestLocalCollectibles(maps, resolvedSkus);
                const out = {
                    decorations: [...maps.decorations.values()],
                    effects: [...maps.effects.values()],
                    nameplates: [...maps.nameplates.values()],
                    frames: [...maps.frames.values()]
                };
                saveCachedCatalog(out);
                return out;
            })().finally(() => { catFetchInFlight = null; });

            return catFetchInFlight;
        };

        // ---------- UserStore & UserProfileStore cosmetics injection (client-sided + synced) ----------
        const origUserMap = new WeakMap();
        const origProfMap = new WeakMap();
        const overrodeHandle = new WeakSet();
        const overrodeGlobal = new WeakSet();
        const touchedUsers = new Set();
        const touchedProfs = new Set();
        const touchedUserIds = new Set();
        const touchedProfIds = new Set();
        let decoUserPatched = false;
        let profStorePatched = false;

        const setUserProp = (u, k, val) => {
            if (u[k] === val) return false;
            try { u[k] = val; return true; } catch {
                try { Object.defineProperty(u, k, { value: val, configurable: true, writable: true, enumerable: true }); return true; } catch { return false; }
            }
        };

        const ensureOrig = u => {
            if (!origUserMap.has(u)) {
                origUserMap.set(u, {
                    username: u.username,
                    globalName: u.globalName,
                    avatarDecorationData: u.avatarDecorationData === undefined ? null : u.avatarDecorationData,
                    collectibles: u.collectibles && typeof u.collectibles === "object" ? Object.assign({}, u.collectibles) : (u.collectibles === undefined ? undefined : null)
                });
            }
            return origUserMap.get(u);
        };

        const origGlobalOf = uid => {
            if (!uid) return "";
            try {
                const US = api.stores.get("UserStore");
                const u = US && US.getUser && US.getUser(uid);
                if (!u) return "";
                const o = origUserMap.get(u);
                if (overrodeGlobal.has(u) && o) return String(o.globalName || "");
                return String(u.globalName || "");
            } catch { return ""; }
        };

        const syncUserDeco = (user, profiles, enabled) => {
            if (!user || !user.id) return false;
            const uid = String(user.id);
            const p = enabled !== null ? profiles[uid] : null;
            const wasTouched = origUserMap.has(user) || touchedUserIds.has(uid);
            if (!p && !wasTouched) return false;
            const orig = ensureOrig(user);
            let changed = false;

            // Username (client-sided claimed @handle)
            if (enabled !== null && p && p.handle) {
                if (!overrodeHandle.has(user)) { orig.username = user.username; overrodeHandle.add(user); }
                if (setUserProp(user, "username", p.handle)) changed = true;
            } else if (overrodeHandle.has(user)) {
                overrodeHandle.delete(user);
                if (setUserProp(user, "username", orig.username)) changed = true;
            }

            // Optional Display Name (leave Discord's own display name untouched if empty)
            if (enabled !== null && p && p.displayName) {
                if (!overrodeGlobal.has(user)) { orig.globalName = user.globalName; overrodeGlobal.add(user); }
                if (setUserProp(user, "globalName", p.displayName)) changed = true;
            } else if (overrodeGlobal.has(user)) {
                overrodeGlobal.delete(user);
                if (setUserProp(user, "globalName", orig.globalName)) changed = true;
            }

            // Avatar Decoration
            const d = enabled && p && p.decoration && p.decoration.asset ? p.decoration : null;
            const wantDeco = d ? { asset: String(d.asset), skuId: String(d.skuId || "0"), expiresAt: null } : orig.avatarDecorationData;
            const curDeco = user.avatarDecorationData || null;
            const sameDeco = (!curDeco && !wantDeco) || (curDeco && wantDeco && curDeco.asset === wantDeco.asset && String(curDeco.skuId || curDeco.sku_id || "") === String(wantDeco.skuId || ""));
            if (!sameDeco && setUserProp(user, "avatarDecorationData", wantDeco)) changed = true;

            // Nameplate & Profile Frame (user.collectibles)
            const np = enabled && p && p.nameplate && p.nameplate.asset ? p.nameplate : null;
            const pf = enabled && p && p.profileFrame && ((p.profileFrame.skuId && p.profileFrame.skuId !== "0") || p.profileFrame.asset) ? p.profileFrame : null;
            const pfRealAsset = pf && pf.asset && !/^frame_\d+$/.test(pf.asset) ? String(pf.asset) : "";
            const curNp = user.collectibles && user.collectibles.nameplate ? user.collectibles.nameplate : null;
            const origNp = orig.collectibles && orig.collectibles.nameplate ? orig.collectibles.nameplate : null;
            const wantNp = np ? { skuId: String(np.skuId || "0"), asset: String(np.asset), label: String(np.label || np.name || ""), palette: String(np.palette || "none"), expiresAt: null } : origNp;
            const curUserPf = user.collectibles && user.collectibles.profileFrame ? user.collectibles.profileFrame : null;
            const origUserPf = orig.collectibles && orig.collectibles.profileFrame ? orig.collectibles.profileFrame : null;
            const wantUserPf = pf ? Object.assign({ skuId: String(pf.skuId || "0"), expiresAt: null }, pfRealAsset ? { asset: pfRealAsset } : {}, pf.name ? { label: String(pf.name) } : {}) : origUserPf;
            const sameNp = (!curNp && !wantNp) || (curNp && wantNp && curNp.asset === wantNp.asset && String(curNp.skuId || curNp.sku_id || "") === String(wantNp.skuId || ""));
            const sameUserPf = (!curUserPf && !wantUserPf) || (curUserPf && wantUserPf && String(curUserPf.skuId || curUserPf.sku_id || "") === String(wantUserPf.skuId || "") && String(curUserPf.asset || "") === String(wantUserPf.asset || ""));
            if (!sameNp || !sameUserPf) {
                if (np || pf) {
                    const nextCol = Object.assign({}, orig.collectibles || {});
                    if (wantNp) nextCol.nameplate = wantNp; else delete nextCol.nameplate;
                    if (wantUserPf) nextCol.profileFrame = wantUserPf; else delete nextCol.profileFrame;
                    if (setUserProp(user, "collectibles", nextCol)) changed = true;
                } else {
                    const restoreCol = orig.collectibles === undefined ? undefined : (orig.collectibles ? Object.assign({}, orig.collectibles) : null);
                    if (setUserProp(user, "collectibles", restoreCol)) changed = true;
                }
            }

            if (p && (p.handle || p.displayName || d || np || pf)) {
                touchedUsers.add(user);
                touchedUserIds.add(uid);
            } else {
                touchedUsers.delete(user);
                touchedUserIds.delete(uid);
            }

            return changed;
        };

        const syncProfileCosmetics = (profObj, uid, profiles, enabled) => {
            if (!profObj || typeof profObj !== "object" || !uid) return false;
            const uidStr = String(uid);
            const p = enabled ? profiles[uidStr] : null;
            const wasTouched = origProfMap.has(profObj) || touchedProfIds.has(uidStr);
            if (!p && !wasTouched) return false;
            if (!origProfMap.has(profObj)) {
                origProfMap.set(profObj, {
                    uid: uidStr,
                    profileEffect: profObj.profileEffect === undefined ? undefined : profObj.profileEffect,
                    profileEffectId: profObj.profileEffectId === undefined ? undefined : profObj.profileEffectId,
                    profileFrame: profObj.profileFrame === undefined ? undefined : profObj.profileFrame,
                    themeColors: Array.isArray(profObj.themeColors) ? profObj.themeColors.slice() : profObj.themeColors,
                    premiumType: profObj.premiumType
                });
            }
            const orig = origProfMap.get(profObj);
            let changed = false;

            // Profile Effect
            const pe = p && p.profileEffect && p.profileEffect.skuId ? p.profileEffect : null;
            const wantPe = pe ? { skuId: String(pe.skuId), expiresAt: null } : orig.profileEffect;
            const wantPeId = pe ? String(pe.skuId) : orig.profileEffectId;
            if ((profObj.profileEffect && profObj.profileEffect.skuId) !== (wantPe && wantPe.skuId)) {
                if (setUserProp(profObj, "profileEffect", wantPe)) changed = true;
            }
            if (profObj.profileEffectId !== wantPeId) {
                if (setUserProp(profObj, "profileEffectId", wantPeId)) changed = true;
            }

            // Profile Frame (type 3)
            const pf = p && p.profileFrame && ((p.profileFrame.skuId && p.profileFrame.skuId !== "0") || p.profileFrame.asset) ? p.profileFrame : null;
            const pfRealAsset = pf && pf.asset && !/^frame_\d+$/.test(pf.asset) ? String(pf.asset) : "";
            const wantPf = pf ? Object.assign(
                { skuId: String(pf.skuId || "0"), expiresAt: null },
                pfRealAsset ? { asset: pfRealAsset } : {},
                pf.name ? { label: String(pf.name) } : {}
            ) : orig.profileFrame;
            const curPf = profObj.profileFrame;
            const samePf = (!curPf && !wantPf) || (curPf && wantPf && String(curPf.skuId || curPf.sku_id || "") === String(wantPf.skuId || "") && String(curPf.asset || "") === String(wantPf.asset || ""));
            if (!samePf) {
                if (setUserProp(profObj, "profileFrame", wantPf)) changed = true;
            }

            // Profile Theme Background Colors (themeColors: [c0, c1])
            const tc = p && Array.isArray(p.themeColors) && p.themeColors.length === 2 ? p.themeColors : null;
            const wantTc = tc ? tc.slice(0, 2) : (Array.isArray(orig.themeColors) ? orig.themeColors.slice() : orig.themeColors);
            const curTc = profObj.themeColors;
            const sameTc = (!curTc && !wantTc) || (Array.isArray(curTc) && Array.isArray(wantTc) && curTc[0] === wantTc[0] && curTc[1] === wantTc[1]);
            if (!sameTc) {
                if (setUserProp(profObj, "themeColors", wantTc)) changed = true;
            }
            const wantPrem = tc ? 2 : orig.premiumType;
            if (profObj.premiumType !== wantPrem) {
                if (setUserProp(profObj, "premiumType", wantPrem)) changed = true;
            }

            if (pe || pf || tc) {
                touchedProfs.add(profObj);
                touchedProfIds.add(uidStr);
            } else {
                touchedProfs.delete(profObj);
                touchedProfIds.delete(uidStr);
            }

            return changed;
        };

        const applyAllDecorations = (restoreOnly = false) => {
            let US = null;
            let UPS = null;
            try {
                US = api.stores.get("UserStore") || api.webpack.findByProps(["getCurrentUser", "getUser"], "getCurrentUser");
                UPS = api.stores.get("UserProfileStore") || api.webpack.findByProps(["getUserProfile"], "getUserProfile");
            } catch { }
            const enabled = restoreOnly ? null : (api.settings.get("unlockDecorations", true) !== false);
            const profiles = restoreOnly ? {} : getAllProfiles();

            // Patch ProfileEffectStore / ProfileFrameStore fallback so retired/exclusive effects & frames still render
            if (!cosmeticStoresPatched && !restoreOnly) {
                try {
                    for (const sn of api.stores.names()) {
                        if (!/ProfileEffect|ProfileFrame|Collectible/i.test(sn)) continue;
                        const st = api.stores.get(sn);
                        if (!st) continue;
                        for (const fnName of ["getProfileEffectById", "getProfileEffect", "getEffect"]) {
                            if (typeof st[fnName] === "function") {
                                api.patch(st, fnName, orig => function (id, ...rest) {
                                    const res = orig.call(this, id, ...rest);
                                    if (res) return res;
                                    const k = id != null ? String(id) : "";
                                    return (k && effectConfigMap.get(k)) || res;
                                });
                            }
                        }
                        for (const fnName of ["getProfileFrameById", "getProfileFrame", "getFrame", "getProfileFrameBySkuId"]) {
                            if (typeof st[fnName] === "function") {
                                api.patch(st, fnName, orig => function (id, ...rest) {
                                    const res = orig.call(this, id, ...rest);
                                    if (res) return res;
                                    const k = id != null ? String(id) : "";
                                    return (k && frameConfigMap.get(k)) || res;
                                });
                            }
                        }
                    }
                    cosmeticStoresPatched = true;
                } catch { }
            }

            if (UPS && !profStorePatched && !restoreOnly) {
                profStorePatched = true;
                for (const fnName of ["getUserProfile", "getGuildMemberProfile"]) {
                    if (typeof UPS[fnName] === "function") {
                        api.patch(UPS, fnName, orig => function (...a) {
                            const res = orig.apply(this, a);
                            const uid = (res && res.userId) || (typeof a[0] === "string" ? a[0] : (typeof a[1] === "string" ? a[1] : null));
                            if (res && uid) {
                                const uidStr = String(uid);
                                const profs = getAllProfiles();
                                if (profs[uidStr] || touchedProfIds.has(uidStr)) {
                                    const on = api.settings.get("unlockDecorations", true) !== false;
                                    syncProfileCosmetics(res, uidStr, profs, on);
                                }
                            }
                            return res;
                        });
                    }
                }
            }

            if (!US) return;
            if (!decoUserPatched && !restoreOnly) {
                decoUserPatched = true;
                for (const fnName of ["getUser", "getCurrentUser", "findByTag"]) {
                    if (typeof US[fnName] === "function") {
                        api.patch(US, fnName, orig => function (...a) {
                            const res = orig.apply(this, a);
                            if (res && res.id) {
                                const uidStr = String(res.id);
                                const profs = getAllProfiles();
                                if (profs[uidStr] || touchedUserIds.has(uidStr)) {
                                    const on = api.settings.get("unlockDecorations", true) !== false;
                                    syncUserDeco(res, profs, on);
                                }
                            }
                            return res;
                        });
                    }
                }
            }
            let changed = false;
            let profChanged = false;
            try {
                const targetIds = new Set([...Object.keys(profiles), ...touchedUserIds, ...touchedProfIds]);
                const cur = US.getCurrentUser && US.getCurrentUser();
                if (cur && cur.id) targetIds.add(String(cur.id));
                for (const uid of targetIds) {
                    const u = US.getUser && US.getUser(uid);
                    if (u && syncUserDeco(u, profiles, enabled)) changed = true;
                    if (UPS && UPS.getUserProfile) {
                        try { if (syncProfileCosmetics(UPS.getUserProfile(uid), uid, profiles, !!enabled)) profChanged = true; } catch { }
                    }
                }
                if (cur && syncUserDeco(cur, profiles, enabled)) changed = true;
            } catch { }
            for (const u of [...touchedUsers]) {
                if (syncUserDeco(u, profiles, enabled)) changed = true;
            }
            for (const pr of [...touchedProfs]) {
                const meta = origProfMap.get(pr);
                const pUid = (pr && pr.userId) || (meta && meta.uid);
                if (pr && pUid && syncProfileCosmetics(pr, pUid, profiles, !!enabled)) profChanged = true;
            }
            if (changed && typeof US.emitChange === "function") {
                try { US.emitChange(); } catch { }
            }
            if ((changed || profChanged) && UPS && typeof UPS.emitChange === "function") {
                try { UPS.emitChange(); } catch { }
            }
        };

        // ---------- shared live profile editor ----------
        bcpCreateEditor = () => {
            const loc = readLocalSelf();
            let draftBadges = normBadges(loc.badges);
            let draftHandle = loc.handle || "";
            let draftDisplay = loc.displayName || "";
            let draftDeco = loc.decoration || null;
            let draftNp = loc.nameplate || null;
            let draftEff = loc.profileEffect || null;
            let draftFrame = loc.profileFrame || null;
            let draftTheme = loc.themeColors || null;

            const me = myId();
            const liveMe = me && getAllProfiles()[me];
            if (liveMe) {
                draftHandle = liveMe.handle || draftHandle;
                draftDisplay = liveMe.displayName !== undefined ? liveMe.displayName : draftDisplay;
                if (Array.isArray(liveMe.badges) && liveMe.badges.length) draftBadges = normBadges(liveMe.badges);
                if (liveMe.decoration && liveMe.decoration.asset) draftDeco = liveMe.decoration;
                if (liveMe.nameplate && liveMe.nameplate.asset) draftNp = liveMe.nameplate;
                if (liveMe.profileEffect && liveMe.profileEffect.skuId) draftEff = liveMe.profileEffect;
                if (liveMe.profileFrame && ((liveMe.profileFrame.skuId && liveMe.profileFrame.skuId !== "0") || liveMe.profileFrame.asset)) draftFrame = liveMe.profileFrame;
                if (Array.isArray(liveMe.themeColors) && liveMe.themeColors.length === 2) draftTheme = liveMe.themeColors;
            }

            let curAvatarUrl = "";
            let curDiscordUser = "";
            let curDiscordDisplay = "";
            try {
                const US = api.stores.get("UserStore");
                const u = US && US.getCurrentUser && US.getCurrentUser();
                if (u) {
                    const o = origUserMap.get(u);
                    curDiscordUser = (overrodeHandle.has(u) && o ? o.username : u.username) || "";
                    curDiscordDisplay = (overrodeGlobal.has(u) && o ? o.globalName : u.globalName) || "";
                    curAvatarUrl = (u.getAvatarURL && u.getAvatarURL(null, 80, false))
                        || (u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=80` : "");
                }
            } catch { }
            if (!curAvatarUrl) curAvatarUrl = "https://cdn.discordapp.com/embed/avatars/0.png";

            const card = h("div", { class: "bcp-ed-card" });
            const status = h("div", { class: "bcp-ed-status" }, "Claim a 1–24 char unique @username and unlock all Discord decorations, effects, nameplates & themes free.");
            const setStatus = (msg, cls) => {
                status.textContent = msg;
                status.className = "bcp-ed-status" + (cls ? " " + cls : "");
            };

            const pvAvWrap = h("div", { class: "bcp-ed-pv-av-wrap" },
                h("img", { class: "bcp-ed-pv-av", src: curAvatarUrl, alt: "" })
            );
            const pvDecoImg = h("img", { class: "bcp-ed-pv-deco", alt: "", style: "display:none" });
            pvAvWrap.append(pvDecoImg);

            const pvDisplay = h("span", { class: "bcp-ed-pv-at" });
            const pvAt = h("span", { class: "bcp-ed-pv-count" });
            const pvCount = h("span", { class: "bcp-ed-pv-count" });
            const pvBadges = h("div", { class: "bcp-ed-pv-badges" });
            const previewBar = h("div", { class: "bcp-ed-preview" },
                h("div", { class: "bcp-ed-pv-user" }, pvAvWrap,
                    h("div", { style: "display:flex;flex-direction:column;gap:2px;min-width:0" },
                        h("div", { style: "display:flex;align-items:center;gap:6px;flex-wrap:wrap" }, pvDisplay, pvCount),
                        pvAt
                    )
                ),
                pvBadges
            );
            const hoverNote = h("div", { class: "bcp-ed-hover" }, "Hover any item to preview; click Save & Apply to sync with Skycord.");

            const updatePreview = () => {
                const cleanU = draftHandle.trim().replace(/^@+/, "");
                const cleanD = draftDisplay.trim();
                const effectiveD = cleanD || curDiscordDisplay || cleanU || curDiscordUser || "User";
                pvDisplay.textContent = effectiveD;
                pvDisplay.className = "bcp-ed-pv-at";
                pvAt.textContent = "@" + (cleanU || curDiscordUser || "username");

                const tags = [draftBadges.length + " badges"];
                if (draftDeco) tags.push("Deco");
                if (draftEff) tags.push("Effect");
                if (draftNp) tags.push("Nameplate");
                if (draftFrame) tags.push("Frame");
                if (draftTheme) tags.push("Theme");
                pvCount.textContent = tags.join(" · ");

                if (draftTheme && draftTheme.length === 2) {
                    previewBar.style.background = `linear-gradient(110deg, ${hexStr(draftTheme[0])}cc, ${hexStr(draftTheme[1])}88)`;
                } else {
                    previewBar.style.background = "";
                }

                if (draftDeco && draftDeco.asset) {
                    pvDecoImg.src = decoUrl(draftDeco.asset, true);
                    pvDecoImg.style.display = "block";
                    pvDecoImg.title = draftDeco.name || "Avatar Decoration";
                } else {
                    pvDecoImg.style.display = "none";
                    pvDecoImg.removeAttribute("src");
                }
                if (!draftBadges.length) {
                    pvBadges.replaceChildren(h("span", { class: "bcp-ed-pv-none" }, "No badges equipped"));
                    return;
                }
                pvBadges.replaceChildren(...draftBadges.map(id => {
                    const info = BADGE_MAP.get(id);
                    if (!info) return null;
                    const img = document.createElement("img");
                    img.src = info.src;
                    img.alt = info.name;
                    img.title = info.name + " (click to remove)";
                    img.draggable = false;
                    img.addEventListener("click", () => {
                        const i = draftBadges.indexOf(id);
                        if (i >= 0) draftBadges.splice(i, 1);
                        renderSections();
                    });
                    return img;
                }).filter(Boolean));
            };

            const handleIn = h("input", { class: "bcp-ed-in", type: "text", maxlength: "24", placeholder: "Username @handle (e.g. x, 1–24 chars)", value: draftHandle });
            handleIn.addEventListener("keydown", e => e.stopPropagation());

            const displayIn = h("input", { class: "bcp-ed-in", type: "text", maxlength: "32", placeholder: "Display Name (local, blank = Discord)", value: draftDisplay });
            displayIn.addEventListener("keydown", e => e.stopPropagation());
            displayIn.addEventListener("input", () => {
                draftDisplay = displayIn.value;
                updatePreview();
            });

            let checkSeq = 0;
            let checkTimer = 0;
            handleIn.addEventListener("input", () => {
                draftHandle = handleIn.value.trim().replace(/^@+/, "");
                updatePreview();
                clearTimeout(checkTimer);
                if (!draftHandle) { setStatus("Username cleared (will show your Discord name).", ""); return; }
                if (!HANDLE_RE.test(draftHandle) || draftHandle.includes("..")) {
                    setStatus("Use 1–24 chars: letters, numbers, _ or .", "bad");
                    return;
                }
                if (findLocalOwner(draftHandle, myId())) {
                    setStatus('Already claimed: "' + draftHandle + '" is taken.', "bad");
                    return;
                }
                setStatus("Checking availability...", "");
                const seq = ++checkSeq;
                checkTimer = setTimeout(async () => {
                    const res = await checkRemoteHandle(draftHandle);
                    if (seq !== checkSeq) return;
                    if (res.status === 404) setStatus("Local check OK (deploy server/ranks-worker.js for global lock).", "");
                    else if (res.available) setStatus('"' + draftHandle + '" is available!', "ok");
                    else setStatus('Already taken: "' + draftHandle + '" belongs to another Skycord user.', "bad");
                }, 280);
            });

            // ---- Section 1: Badges ----
            let syncAll3Btn = () => {};
            const sectionsHost = h("div");
            const renderSections = () => {
                updatePreview();
                syncAll3Btn();
                sectionsHost.replaceChildren(...BADGE_GROUPS.map(groupName => {
                    const items = BADGES.filter(b => b.group === groupName);
                    const equippedInGroup = items.filter(b => draftBadges.includes(b.id)).length;
                    const grid = h("div", { class: "bcp-ed-grid" }, ...items.map(b => {
                        const active = draftBadges.includes(b.id);
                        const btn = h("button", { type: "button", class: "bcp-ed-b" + (active ? " on" : ""), title: b.name, "aria-label": b.name });
                        const img = document.createElement("img");
                        img.src = b.src;
                        img.alt = b.name;
                        img.draggable = false;
                        btn.append(img);
                        btn.addEventListener("mouseenter", () => { hoverNote.textContent = b.name + (active ? " · Equipped" : " · Click to equip"); });
                        btn.addEventListener("mouseleave", () => { hoverNote.textContent = "Hover any item to preview; click Save & Apply to sync with Skycord."; });
                        btn.addEventListener("click", () => {
                            const idx = draftBadges.indexOf(b.id);
                            if (idx >= 0) draftBadges.splice(idx, 1);
                            else draftBadges.push(b.id);
                            renderSections();
                        });
                        return btn;
                    }));
                    return h("div", { class: "bcp-ed-sec" },
                        h("div", { class: "bcp-ed-sec-h" },
                            h("span", null, groupName),
                            h("span", null, equippedInGroup + "/" + items.length)
                        ),
                        grid
                    );
                }));
            };
            renderSections();

            // Shared catalog state across collectible tabs
            let cat = loadCachedCatalog();
            let pruneSaveTimer = 0;
            let autoExtractedOnce = false;
            const schedulePruneSave = () => {
                if (pruneSaveTimer) return;
                pruneSaveTimer = trackTimeout(() => {
                    pruneSaveTimer = 0;
                    saveCachedCatalog(cat);
                }, 800);
            };
            let errBurstCount = 0;
            let errBurstStart = 0;
            const buildFilterBrowser = opts => {
                let q = "";
                let activeCat = "All";
                let renderSeq = 0;
                let rafId = 0;
                let liveVisible = 0;
                const search = h("input", { class: "bcp-ed-in", type: "text", placeholder: opts.placeholder });
                search.addEventListener("keydown", e => e.stopPropagation());
                const refreshBtn = h("button", { type: "button", class: "bcp-ed-btn ghost" }, "Extract All from Discord");
                const removeBtn = h("button", { type: "button", class: "bcp-ed-btn ghost" }, "Remove");
                const catsRow = h("div", { class: "bcp-deco-cats" });
                const metaCount = h("span", null, "");
                const showAllBtn = h("button", { type: "button", class: "bcp-cat-all-btn", style: "display:none" }, "Show All");
                const metaRow = h("div", { class: "bcp-cat-meta" }, metaCount, showAllBtn);
                const grid = h("div", { class: opts.gridClass });

                showAllBtn.addEventListener("click", () => {
                    activeCat = "All";
                    q = "";
                    search.value = "";
                    render();
                });

                // Lightweight O(1) active-tile highlight toggle (avoids rebuilding 1000+ DOM tiles on every click)
                const syncSelection = () => {
                    updatePreview();
                    const activeKey = typeof opts.getActiveKey === "function" ? opts.getActiveKey() : null;
                    if (activeKey === undefined) return;
                    for (const prevOn of grid.querySelectorAll(".on")) {
                        if (prevOn.dataset.bcpKey !== activeKey) {
                            prevOn.classList.remove("on");
                            if (typeof prevOn.__bcpDeactivate === "function") prevOn.__bcpDeactivate();
                        }
                    }
                    if (activeKey) {
                        for (const el of grid.children) {
                            if (el.dataset && el.dataset.bcpKey === activeKey) {
                                el.classList.add("on");
                                if (typeof el.__bcpActivate === "function") el.__bcpActivate();
                                break;
                            }
                        }
                    }
                };

                const makeOnBroken = (item, seq) => btn => {
                    if (btn && btn.isConnected) btn.remove();
                    const now = Date.now();
                    if (now - errBurstStart > 5000) { errBurstStart = now; errBurstCount = 0; }
                    errBurstCount++;
                    // Never wipe valid cached collectibles during offline states or CDN 429 bursts
                    if (navigator.onLine !== false && errBurstCount <= 8 && typeof opts.onPrune === "function") {
                        const removed = opts.onPrune(item);
                        if (removed) {
                            schedulePruneSave();
                            syncTabCounts();
                        }
                    }
                    if (seq === renderSeq) {
                        liveVisible = Math.max(0, liveVisible - 1);
                        const totalNow = opts.getList().length;
                        metaCount.textContent = `Showing all ${liveVisible} of ${totalNow}`;
                    }
                };

                const render = () => {
                    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
                    const seq = ++renderSeq;
                    updatePreview();
                    const list = opts.getList();

                    const catCounts = new Map();
                    let orbCount = 0;
                    for (const x of list) {
                        if (x && x.isOrb) orbCount++;
                        if (x && x.category) catCounts.set(x.category, (catCounts.get(x.category) || 0) + 1);
                    }
                    const catEntries = [["All", list.length]];
                    if (orbCount > 0) catEntries.push(["Orbs", orbCount]);
                    for (const [c, cnt] of catCounts.entries()) {
                        if (c !== "All" && c !== "Orbs") catEntries.push([c, cnt]);
                    }
                    const catNames = catEntries.map(x => x[0]);
                    if (!catNames.includes(activeCat)) activeCat = "All";
                    catsRow.replaceChildren(...catEntries.map(([c, cnt]) => {
                        const b = h("button", { type: "button", class: "bcp-deco-cat" + (activeCat === c ? " on" : "") }, `${c} (${cnt})`);
                        b.addEventListener("click", () => { activeCat = c; render(); });
                        return b;
                    }));

                    const ql = q.trim().toLowerCase();
                    const filtered = list.filter(item => {
                        if (activeCat === "Orbs") {
                            if (!item.isOrb && !/\borb(s)?\b/i.test(String(item.category || ""))) return false;
                        } else if (activeCat !== "All" && item.category !== activeCat) {
                            return false;
                        }
                        if (ql && !String(item.name || "").toLowerCase().includes(ql) && !String(item.category || "").toLowerCase().includes(ql) && !String(item.skuId || "").includes(ql)) return false;
                        return true;
                    });

                    showAllBtn.style.display = (activeCat !== "All" || ql) && list.length ? "" : "none";
                    showAllBtn.textContent = `Show All (${list.length})`;

                    if (!filtered.length) {
                        liveVisible = 0;
                        metaCount.textContent = list.length ? `0 of ${list.length}` : "0 items loaded";
                        grid.replaceChildren(h("div", { class: "bcp-deco-empty", style: "grid-column:1/-1" },
                            list.length ? "No items match your search." : opts.emptyText
                        ));
                        return;
                    }

                    // Render ALL matching items smoothly (zero 240 cap!) in non-blocking rAF chunks
                    const BATCH = 100;
                    liveVisible = filtered.length;
                    const firstSlice = filtered.slice(0, BATCH);
                    grid.replaceChildren(...firstSlice.map(item => opts.renderTile(item, syncSelection, makeOnBroken(item, seq))));
                    let idx = firstSlice.length;
                    metaCount.textContent = idx < filtered.length
                        ? `Loading all ${idx} / ${liveVisible}...`
                        : `Showing all ${liveVisible} of ${list.length}`;

                    if (idx < filtered.length) {
                        const pump = () => {
                            rafId = 0;
                            if (seq !== renderSeq || !grid.isConnected) return;
                            const end = Math.min(idx + BATCH, filtered.length);
                            const frag = document.createDocumentFragment();
                            for (let i = idx; i < end; i++) frag.append(opts.renderTile(filtered[i], syncSelection, makeOnBroken(filtered[i], seq)));
                            grid.append(frag);
                            idx = end;
                            const totalNow = opts.getList().length;
                            metaCount.textContent = idx < filtered.length
                                ? `Loading all ${idx} / ${liveVisible}...`
                                : `Showing all ${liveVisible} of ${totalNow}`;
                            if (idx < filtered.length) rafId = requestAnimationFrame(pump);
                        };
                        rafId = requestAnimationFrame(pump);
                    }
                };

                let searchDeb = 0;
                search.addEventListener("input", () => {
                    q = search.value;
                    clearTrackedTimeout(searchDeb);
                    searchDeb = trackTimeout(() => { searchDeb = 0; render(); }, 120);
                });
                removeBtn.addEventListener("click", () => { opts.onRemove(); syncSelection(); });
                refreshBtn.addEventListener("click", async () => {
                    refreshBtn.disabled = true;
                    refreshBtn.textContent = "Extracting...";
                    setStatus("Scanning ALL Discord Shop, Orbs, Quests, Exclusive & Profile Frames...", "");
                    cat = await extractDiscordCollectibles(true, (msg, partial) => {
                        if (partial) { cat = partial; syncTabCounts(); }
                        setStatus(msg, "");
                    });
                    syncTabCounts();
                    refreshBtn.disabled = false;
                    refreshBtn.textContent = "Extract All from Discord";
                    const total = cat.decorations.length + cat.effects.length + cat.nameplates.length + cat.frames.length;
                    setStatus(total
                        ? `Unlocked ALL ${cat.decorations.length} avatar decorations, ${cat.effects.length} profile effects, ${cat.nameplates.length} nameplates & ${cat.frames.length} profile frames!`
                        : "Open Discord Shop once, then click Extract All again.", total ? "ok" : "bad");
                    render();
                });

                const pane = h("div", { style: "display:none" },
                    h("div", { class: "bcp-deco-bar" }, search, refreshBtn, removeBtn),
                    catsRow,
                    metaRow,
                    grid
                );
                return { pane, render, pauseMedia: () => { for (const v of grid.querySelectorAll("video")) { try { v.pause(); } catch { } v.remove(); } } };
            };

            // ---- Section 2: Avatar Decorations (type 0) ----
            const decoUi = buildFilterBrowser({
                placeholder: "Search all avatar decorations (shop, orbs, exclusive)...",
                emptyText: 'Click "Extract All from Discord" above to load ALL Avatar Decorations free.',
                gridClass: "bcp-deco-grid",
                getList: () => cat.decorations || [],
                getActiveKey: () => (draftDeco && draftDeco.asset) || "",
                onRemove: () => { draftDeco = null; },
                onPrune: d => {
                    const before = (cat.decorations || []).length;
                    cat.decorations = (cat.decorations || []).filter(x => x.asset !== d.asset);
                    return cat.decorations.length !== before;
                },
                renderTile: (d, syncSel, onBroken) => {
                    const isAct = () => !!(draftDeco && draftDeco.asset === d.asset);
                    const active = isAct();
                    const btn = h("button", { type: "button", class: "bcp-deco-tile" + (active ? " on" : ""), title: `${d.name} (${d.category}${d.isOrb ? " · Orbs" : ""})` });
                    btn.dataset.bcpKey = d.asset;
                    const av = document.createElement("img");
                    av.className = "bcp-deco-tile-av";
                    av.src = curAvatarUrl;
                    av.alt = "";
                    const fg = document.createElement("img");
                    fg.className = "bcp-deco-tile-fg";
                    fg.loading = "lazy";
                    fg.src = decoUrl(d.asset, active);
                    fg.alt = d.name;
                    fg.onerror = () => onBroken(btn);
                    btn.__bcpActivate = () => { fg.src = decoUrl(d.asset, true); };
                    btn.__bcpDeactivate = () => { fg.src = decoUrl(d.asset, false); };
                    btn.append(av, fg);
                    btn.addEventListener("mouseenter", () => {
                        fg.src = decoUrl(d.asset, true);
                        hoverNote.textContent = `${d.name} (${d.category}${d.isOrb ? " · Orbs" : ""}) · ${isAct() ? "Equipped" : "Free · Click to equip"}`;
                    });
                    btn.addEventListener("mouseleave", () => {
                        if (!isAct()) fg.src = decoUrl(d.asset, false);
                        hoverNote.textContent = "Hover any item to preview; click Save & Apply to sync.";
                    });
                    btn.addEventListener("click", () => {
                        draftDeco = isAct() ? null : { asset: d.asset, skuId: d.skuId || "0", name: d.name || "" };
                        syncSel();
                    });
                    return btn;
                }
            });

            // ---- Section 3: Profile Effects (type 1) ----
            const fxUi = buildFilterBrowser({
                placeholder: "Search all profile effects (shop, orbs, exclusive)...",
                emptyText: 'Click "Extract All from Discord" to load ALL Profile Effects free.',
                gridClass: "bcp-fx-grid",
                getList: () => cat.effects || [],
                getActiveKey: () => (draftEff && String(draftEff.skuId)) || "",
                onRemove: () => { draftEff = null; },
                onPrune: ef => {
                    const before = (cat.effects || []).length;
                    cat.effects = (cat.effects || []).filter(x => String(x.skuId) !== String(ef.skuId));
                    return cat.effects.length !== before;
                },
                renderTile: (ef, syncSel, onBroken) => {
                    const key = String(ef.skuId);
                    const isAct = () => !!(draftEff && String(draftEff.skuId) === key);
                    const active = isAct();
                    const btn = h("button", { type: "button", class: "bcp-fx-tile" + (active ? " on" : ""), title: `${ef.name} (${ef.category}${ef.isOrb ? " · Orbs" : ""})` });
                    btn.dataset.bcpKey = key;
                    const img = document.createElement("img");
                    img.className = "bcp-fx-img";
                    img.loading = "lazy";
                    const staticSrc = ef.staticSrc || ef.thumbnail;
                    img.src = active ? ef.thumbnail : staticSrc;
                    img.alt = ef.name;
                    let triedAlt = false;
                    img.onerror = () => {
                        if (!triedAlt && ef.thumbnail && img.src !== ef.thumbnail) { triedAlt = true; img.src = ef.thumbnail; return; }
                        onBroken(btn);
                    };
                    btn.__bcpActivate = () => { img.src = ef.thumbnail; };
                    btn.__bcpDeactivate = () => { img.src = staticSrc; };
                    const lbl = h("div", { class: "bcp-fx-lbl" }, ef.name);
                    btn.append(img, lbl);
                    btn.addEventListener("mouseenter", () => {
                        img.src = ef.thumbnail;
                        hoverNote.textContent = `${ef.name} (${ef.category}${ef.isOrb ? " · Orbs" : ""}) · ${isAct() ? "Equipped" : "Free · Click to equip"}`;
                    });
                    btn.addEventListener("mouseleave", () => {
                        if (!isAct()) img.src = staticSrc;
                        hoverNote.textContent = "Hover any item to preview; click Save & Apply to sync.";
                    });
                    btn.addEventListener("click", () => {
                        draftEff = isAct() ? null : { skuId: key, id: String(ef.id || ef.skuId), name: ef.name || "" };
                        syncSel();
                    });
                    return btn;
                }
            });

            // ---- Section 4: Nameplates (type 2) ----
            const npUi = buildFilterBrowser({
                placeholder: "Search all nameplates (shop, orbs, exclusive)...",
                emptyText: 'Click "Extract All from Discord" to load ALL Discord Nameplates free.',
                gridClass: "bcp-np-grid",
                getList: () => cat.nameplates || [],
                getActiveKey: () => (draftNp && draftNp.asset) || "",
                onRemove: () => { draftNp = null; },
                onPrune: np => {
                    const before = (cat.nameplates || []).length;
                    cat.nameplates = (cat.nameplates || []).filter(x => x.asset !== np.asset);
                    return cat.nameplates.length !== before;
                },
                renderTile: (np, syncSel, onBroken) => {
                    const isAct = () => !!(draftNp && draftNp.asset === np.asset);
                    const active = isAct();
                    const tint = PALETTE_COLOR[np.palette] || "#2b2d31";
                    const btn = h("button", {
                        type: "button",
                        class: "bcp-np-tile" + (active ? " on" : ""),
                        title: `${np.name} (${np.category}${np.isOrb ? " · Orbs" : ""})`,
                        style: `background:linear-gradient(95deg,rgba(20,22,28,.9),${tint}55)`
                    });
                    btn.dataset.bcpKey = np.asset;
                    const bgImg = document.createElement("img");
                    bgImg.className = "bcp-np-bg";
                    bgImg.loading = "lazy";
                    const primaryBg = np.staticUrl || npStaticUrl(np.asset);
                    const skuBg = (np.skuId && SNOW_ID_RE.test(String(np.skuId))) ? `https://cdn.discordapp.com/media/v1/collectibles-shop/${np.skuId}/static` : "";
                    bgImg.src = primaryBg;
                    bgImg.alt = "";
                    let triedSkuBg = false;
                    bgImg.onerror = () => {
                        if (!triedSkuBg && skuBg && bgImg.src !== skuBg) { triedSkuBg = true; bgImg.src = skuBg; return; }
                        onBroken(btn);
                    };
                    let vid = null;
                    const stopVid = () => { if (vid) { try { vid.pause(); } catch { } vid.remove(); vid = null; } };
                    btn.__bcpDeactivate = stopVid;
                    const av = document.createElement("img");
                    av.className = "bcp-np-av";
                    av.src = curAvatarUrl;
                    av.alt = "";
                    const lbl = h("span", { class: "bcp-np-name" }, np.name);
                    btn.append(bgImg, av, lbl);
                    btn.addEventListener("mouseenter", () => {
                        hoverNote.textContent = `${np.name} (${np.category}${np.isOrb ? " · Orbs" : ""}) · ${isAct() ? "Equipped" : "Free · Click to equip"}`;
                        const vSrc = np.videoUrl || npWebmUrl(np.asset);
                        if (!vid && vSrc) {
                            vid = document.createElement("video");
                            vid.className = "bcp-np-bg";
                            vid.src = vSrc;
                            vid.autoplay = true;
                            vid.loop = true;
                            vid.muted = true;
                            vid.playsInline = true;
                            vid.onerror = stopVid;
                            btn.prepend(vid);
                        }
                    });
                    btn.addEventListener("mouseleave", () => {
                        if (!isAct()) stopVid();
                        hoverNote.textContent = "Hover any item to preview; click Save & Apply to sync.";
                    });
                    btn.addEventListener("click", () => {
                        draftNp = isAct() ? null : { asset: np.asset, skuId: np.skuId || "0", palette: np.palette || "none", label: np.name || "" };
                        if (!isAct()) stopVid();
                        syncSel();
                    });
                    return btn;
                }
            });

            // ---- Section 5: Profile Frames (type 3) ----
            const frameKeyOf = fr => (fr && fr.skuId && fr.skuId !== "0") ? String(fr.skuId) : String((fr && fr.asset) || "");
            const frameUi = buildFilterBrowser({
                placeholder: "Search all profile frames (shop, orbs, exclusive)...",
                emptyText: 'Click "Extract All from Discord" to load ALL Profile Frames free.',
                gridClass: "bcp-fx-grid",
                getList: () => cat.frames || [],
                getActiveKey: () => (draftFrame && frameKeyOf(draftFrame)) || "",
                onRemove: () => { draftFrame = null; },
                onPrune: fr => {
                    const before = (cat.frames || []).length;
                    const k = frameKeyOf(fr);
                    cat.frames = (cat.frames || []).filter(x => frameKeyOf(x) !== k);
                    return cat.frames.length !== before;
                },
                renderTile: (fr, syncSel, onBroken) => {
                    const frKey = frameKeyOf(fr);
                    const isAct = () => !!(draftFrame && frameKeyOf(draftFrame) === frKey && frKey);
                    const active = isAct();
                    const btn = h("button", { type: "button", class: "bcp-fx-tile" + (active ? " on" : ""), title: `${fr.name} (${fr.category}${fr.isOrb ? " · Orbs" : ""})` });
                    btn.dataset.bcpKey = frKey;

                    // Stack all frame layers so full border (top + sides + bottom) previews cleanly
                    const staticLayers = (Array.isArray(fr.layerUrls) && fr.layerUrls.length)
                        ? fr.layerUrls
                        : [fr.staticSrc || fr.thumbnail].filter(Boolean);
                    const animLayers = (Array.isArray(fr.animLayerUrls) && fr.animLayerUrls.length === staticLayers.length)
                        ? fr.animLayerUrls
                        : staticLayers.map((u, i) => (i === 0 && fr.thumbnail) ? fr.thumbnail : u);

                    let aliveLayers = staticLayers.length;
                    const layerImgs = [];
                    if (!aliveLayers) {
                        queueMicrotask(() => onBroken(btn));
                    } else {
                        for (let i = 0; i < staticLayers.length; i++) {
                            const sUrl = staticLayers[i];
                            const aUrl = animLayers[i] || sUrl;
                            const img = document.createElement("img");
                            img.className = "bcp-fr-img";
                            img.loading = "lazy";
                            img.src = active ? aUrl : sUrl;
                            img.alt = i === 0 ? fr.name : "";
                            let fellBack = false;
                            img.onerror = () => {
                                if (!fellBack && img.src !== sUrl) { fellBack = true; img.src = sUrl; return; }
                                img.remove();
                                aliveLayers--;
                                if (aliveLayers <= 0) onBroken(btn);
                            };
                            layerImgs.push({ img, sUrl, aUrl });
                            btn.append(img);
                        }
                    }

                    btn.__bcpActivate = () => { for (const { img, aUrl } of layerImgs) if (img.isConnected && aUrl) img.src = aUrl; };
                    btn.__bcpDeactivate = () => { for (const { img, sUrl } of layerImgs) if (img.isConnected && sUrl) img.src = sUrl; };
                    const lbl = h("div", { class: "bcp-fx-lbl" }, fr.name);
                    btn.append(lbl);
                    btn.addEventListener("mouseenter", () => {
                        for (const { img, aUrl } of layerImgs) if (img.isConnected && aUrl) img.src = aUrl;
                        hoverNote.textContent = `${fr.name} (${fr.category}${fr.isOrb ? " · Orbs" : ""}) · ${isAct() ? "Equipped" : "Free · Click to equip"}`;
                    });
                    btn.addEventListener("mouseleave", () => {
                        if (!isAct()) {
                            for (const { img, sUrl } of layerImgs) if (img.isConnected && sUrl) img.src = sUrl;
                        }
                        hoverNote.textContent = "Hover any item to preview; click Save & Apply to sync.";
                    });
                    btn.addEventListener("click", () => {
                        const sku = String(fr.skuId || "0");
                        const safeAsset = fr.asset || (sku && sku !== "0" ? ("frame_" + sku) : "");
                        draftFrame = isAct() ? null : { asset: safeAsset, skuId: sku, name: fr.name || "" };
                        syncSel();
                    });
                    return btn;
                }
            });

            // ---- Section 6: Profile Themes & Backgrounds (themeColors) ----
            const themePane = h("div", { style: "display:none" });
            const primaryIn = h("input", { type: "color", value: hexStr(draftTheme ? draftTheme[0] : 0x1e2230) });
            const accentIn = h("input", { type: "color", value: hexStr(draftTheme ? draftTheme[1] : 0x5865f2) });
            const presetsHost = h("div", { class: "bcp-th-presets" });
            const renderThemes = () => {
                updatePreview();
                if (draftTheme && draftTheme.length === 2) {
                    primaryIn.value = hexStr(draftTheme[0]);
                    accentIn.value = hexStr(draftTheme[1]);
                }
                presetsHost.replaceChildren(...THEME_PRESETS.map(tp => {
                    const active = !!(draftTheme && draftTheme[0] === tp.colors[0] && draftTheme[1] === tp.colors[1]);
                    const chip = h("button", { type: "button", class: "bcp-th-chip" + (active ? " on" : "") },
                        h("span", { class: "bcp-th-sw", style: `background:linear-gradient(135deg,${hexStr(tp.colors[0])},${hexStr(tp.colors[1])})` }),
                        tp.name
                    );
                    chip.addEventListener("click", () => {
                        draftTheme = active ? null : tp.colors.slice();
                        renderThemes();
                    });
                    return chip;
                }));
            };
            const applyPick = () => {
                draftTheme = [hexInt(primaryIn.value), hexInt(accentIn.value)];
                renderThemes();
            };
            primaryIn.addEventListener("input", applyPick);
            accentIn.addEventListener("input", applyPick);
            const clearThemeBtn = h("button", { type: "button", class: "bcp-ed-btn ghost" }, "Reset Theme");
            clearThemeBtn.addEventListener("click", () => { draftTheme = null; renderThemes(); });

            themePane.append(
                h("div", { class: "bcp-ed-sec" },
                    h("div", { class: "bcp-ed-sec-h" }, h("span", null, "Profile Background Presets"), h("span", null, "Nitro Free")),
                    presetsHost
                ),
                h("div", { class: "bcp-th-pick-row" },
                    h("label", { class: "bcp-th-lbl" }, "Primary", primaryIn),
                    h("label", { class: "bcp-th-lbl" }, "Accent", accentIn),
                    clearThemeBtn
                )
            );

            // Official Discord Account HypeSquad House (real /hypesquad/online API)
            let activeHs = getCurrentHypeSquad();
            let hsBusy = false;
            const hsStateLbl = h("span");
            const hsBtns = [];
            const hsRow = h("div", { class: "bcp-hs-row" });
            const renderHs = () => {
                const cur = HYPESQUAD_HOUSES.find(x => x.id === activeHs);
                hsStateLbl.textContent = cur ? `${cur.name} (${cur.colorName})` : "None";
                hsStateLbl.style.color = cur ? "#ffffff" : "#71717a";
                for (const { id, btn } of hsBtns) {
                    btn.disabled = hsBusy;
                    btn.classList.toggle("on", id === activeHs);
                }
            };
            const applyHouse = async houseId => {
                if (hsBusy) return;
                hsBusy = true;
                renderHs();
                const house = HYPESQUAD_HOUSES.find(x => x.id === houseId);
                setStatus(house ? `Setting Discord HypeSquad to ${house.name} (${house.colorName})...` : "Leaving Discord HypeSquad House...", "");
                const res = await setOfficialHypeSquad(houseId);
                hsBusy = false;
                if (res.ok) {
                    activeHs = res.houseId;
                    renderHs();
                    setStatus(house
                        ? `Official Discord HypeSquad set to ${house.name} (${house.colorName}, house_id: ${house.id})!`
                        : "Left Discord HypeSquad House.", "ok");
                    scan();
                } else {
                    renderHs();
                    setStatus("HypeSquad update failed: " + res.error, "bad");
                }
            };
            for (const hs of HYPESQUAD_HOUSES) {
                const badgeInfo = BADGE_MAP.get(hs.badgeId);
                const img = document.createElement("img");
                img.src = badgeInfo ? badgeInfo.src : "";
                img.alt = hs.name;
                img.draggable = false;
                const btn = h("button", {
                    type: "button",
                    class: "bcp-hs-btn",
                    style: `--hs:${hs.color}`,
                    title: `Set real Discord HypeSquad badge: house_id=${hs.id} (${hs.name} · ${hs.colorName})`
                }, img, h("span", null, `${hs.id} · ${hs.name} (${hs.colorName})`));
                btn.addEventListener("click", () => applyHouse(hs.id));
                hsBtns.push({ id: hs.id, btn });
                hsRow.append(btn);
            }
            const ALL_HS_IDS = ["bravery", "brilliance", "balance"];
            const all3Btn = h("button", {
                type: "button",
                class: "bcp-hs-btn",
                style: "--hs:#f4ca6c",
                title: "Equip/remove all 3 HypeSquad Houses (Bravery + Brilliance + Balance) on your profile at the same time (client & Skycord)"
            }, "All 3 (Skycord)");
            syncAll3Btn = () => {
                const allOn = ALL_HS_IDS.every(id => draftBadges.includes(id));
                all3Btn.classList.toggle("on", allOn);
                all3Btn.textContent = allOn ? "All 3 Equipped" : "All 3 (Skycord)";
            };
            all3Btn.addEventListener("click", () => {
                const allOn = ALL_HS_IDS.every(id => draftBadges.includes(id));
                if (allOn) {
                    for (const id of ALL_HS_IDS) {
                        const idx = draftBadges.indexOf(id);
                        if (idx >= 0) draftBadges.splice(idx, 1);
                    }
                    setStatus("Removed all 3 HypeSquad House badges from draft — click Save & Apply to sync.", "");
                } else {
                    for (const id of ALL_HS_IDS) if (!draftBadges.includes(id)) draftBadges.push(id);
                    setStatus("Equipped all 3 HypeSquad Houses (Bravery + Brilliance + Balance) — click Save & Apply to sync!", "ok");
                }
                syncAll3Btn();
                renderSections();
            });
            syncAll3Btn();
            hsRow.append(all3Btn);

            const leaveHsBtn = h("button", { type: "button", class: "bcp-hs-btn", style: "--hs:#f0757c", title: "Remove official HypeSquad House badge" }, "Leave");
            leaveHsBtn.addEventListener("click", () => applyHouse(0));
            hsBtns.push({ id: -1, btn: leaveHsBtn });
            hsRow.append(leaveHsBtn);
            renderHs();

            const hsBox = h("div", { class: "bcp-hs-box" },
                h("div", { class: "bcp-ed-sec-h", style: "margin-bottom:0" },
                    h("span", null, "Official HypeSquad Badge (Account)"),
                    hsStateLbl),
                hsRow,
                h("div", { class: "bcp-hs-sub" }, "Discord's API allows 1 official house at a time (/hypesquad/online). Click All 3 (Skycord) or toggle multiple houses below to display all 3 at once.")
            );

            const badgePane = h("div", null, hsBox, sectionsHost);

            let activeTab = "badges";
            const tabBadges = h("button", { type: "button", class: "bcp-ed-tab on" });
            const tabDecos = h("button", { type: "button", class: "bcp-ed-tab" });
            const tabFx = h("button", { type: "button", class: "bcp-ed-tab" });
            const tabNp = h("button", { type: "button", class: "bcp-ed-tab" });
            const tabFrames = h("button", { type: "button", class: "bcp-ed-tab" });
            const tabTheme = h("button", { type: "button", class: "bcp-ed-tab" });

            const syncTabCounts = () => {
                tabBadges.textContent = `Badges (${BADGES.length})`;
                tabDecos.textContent = `Avatar Decorations (${(cat.decorations || []).length || "All"})`;
                tabFx.textContent = `Profile Effects (${(cat.effects || []).length || "All"})`;
                tabNp.textContent = `Nameplates (${(cat.nameplates || []).length || "All"})`;
                tabFrames.textContent = `Profile Frames (${(cat.frames || []).length || "All"})`;
                tabTheme.textContent = `Profile Themes`;
            };
            syncTabCounts();

            const switchTab = tab => {
                if (activeTab === "np" && tab !== "np") npUi.pauseMedia();
                activeTab = tab;
                const pairs = [
                    ["badges", tabBadges, badgePane, renderSections],
                    ["decos", tabDecos, decoUi.pane, decoUi.render],
                    ["fx", tabFx, fxUi.pane, fxUi.render],
                    ["np", tabNp, npUi.pane, npUi.render],
                    ["frames", tabFrames, frameUi.pane, frameUi.render],
                    ["theme", tabTheme, themePane, renderThemes]
                ];
                for (const [k, btn, pane, fn] of pairs) {
                    const on = k === tab;
                    btn.className = "bcp-ed-tab" + (on ? " on" : "");
                    pane.style.display = on ? "" : "none";
                    if (on) fn();
                }
                if (!autoExtractedOnce && (tab === "decos" || tab === "fx" || tab === "np" || tab === "frames")) {
                    const tabEmpty = (tab === "decos" && !cat.decorations.length)
                        || (tab === "fx" && !cat.effects.length)
                        || (tab === "np" && !cat.nameplates.length)
                        || (tab === "frames" && !cat.frames.length);
                    if (tabEmpty) {
                        autoExtractedOnce = true;
                        extractDiscordCollectibles(true, (msg, partial) => {
                            if (partial) { cat = partial; syncTabCounts(); }
                            setStatus(msg, "");
                        }).then(next => {
                            cat = next;
                            syncTabCounts();
                            const cur = pairs.find(p => p[0] === activeTab);
                            if (cur) cur[3]();
                        });
                    }
                }
            };
            tabBadges.addEventListener("click", () => switchTab("badges"));
            tabDecos.addEventListener("click", () => switchTab("decos"));
            tabFx.addEventListener("click", () => switchTab("fx"));
            tabNp.addEventListener("click", () => switchTab("np"));
            tabFrames.addEventListener("click", () => switchTab("frames"));
            tabTheme.addEventListener("click", () => switchTab("theme"));

            extractDiscordCollectibles(false, (msg, partial) => {
                if (partial) { cat = partial; syncTabCounts(); }
            }).then(next => {
                cat = next;
                syncTabCounts();
                if (activeTab === "decos") decoUi.render();
                else if (activeTab === "fx") fxUi.render();
                else if (activeTab === "np") npUi.render();
                else if (activeTab === "frames") frameUi.render();
                else if (activeTab === "theme") renderThemes();
            });

            const saveBtn = h("button", { type: "button", class: "bcp-ed-btn" }, "Save & Apply");
            saveBtn.addEventListener("click", async () => {
                const clean = handleIn.value.trim().replace(/^@+/, "");
                const cleanDisplay = displayIn.value.trim().slice(0, 32);
                if (clean && (!HANDLE_RE.test(clean) || clean.includes(".."))) {
                    setStatus("Invalid username format (1–24 chars).", "bad");
                    return;
                }
                saveBtn.disabled = true;
                saveBtn.textContent = "Saving...";
                const cleanBadges = normBadges(draftBadges);
                const extras = {
                    decoration: draftDeco,
                    nameplate: draftNp,
                    profileEffect: draftEff,
                    profileFrame: draftFrame,
                    themeColors: draftTheme
                };
                writeLocalSelf(Object.assign({ handle: clean, displayName: cleanDisplay, badges: cleanBadges }, extras));
                const res = await saveRemoteProfile(clean, cleanBadges, extras);
                saveBtn.disabled = false;
                saveBtn.textContent = "Save & Apply";

                if (res.ok) {
                    setStatus("Saved & synced! Everyone using Skycord sees your custom profile.", "ok");
                    applyAllDecorations();
                    scan();
                } else if (res.status === 404) {
                    const uid = myId();
                    if (uid) {
                        window.__skycordRanks = Object.assign({}, window.__skycordRanks);
                        window.__skycordRanks.customProfiles = Object.assign({}, window.__skycordRanks.customProfiles, {
                            [uid]: Object.assign({ handle: clean, badges: cleanBadges.slice() },
                                cleanDisplay ? { displayName: cleanDisplay } : {},
                                draftDeco ? { decoration: draftDeco } : {},
                                draftNp ? { nameplate: draftNp } : {},
                                draftEff ? { profileEffect: draftEff } : {},
                                draftFrame ? { profileFrame: draftFrame } : {},
                                draftTheme ? { themeColors: draftTheme } : {})
                        });
                        window.dispatchEvent(new CustomEvent("skycord-ranks"));
                    } else {
                        applyAllDecorations();
                        scan();
                    }
                    setStatus("Applied locally. Redeploy server/ranks-worker.js in Cloudflare so all Skycord users see everything!", "");
                } else {
                    applyAllDecorations();
                    scan();
                    setStatus(res.error || "Could not save profile.", "bad");
                }
            });

            const clearBtn = h("button", { type: "button", class: "bcp-ed-btn ghost" }, "Clear Badges");
            clearBtn.addEventListener("click", () => { draftBadges = []; renderSections(); });

            const allBtn = h("button", { type: "button", class: "bcp-ed-btn ghost" }, "Select All");
            allBtn.addEventListener("click", () => { draftBadges = BADGES.map(b => b.id); renderSections(); });

            card.append(
                h("div", { class: "bcp-ed-head" },
                    h("div", { class: "bcp-ed-title" }, "Skycord Profile", h("span", { class: "bcp-ed-tag" }, "Free · Synced")),
                    h("div", { style: "display:flex;gap:6px" }, allBtn, clearBtn)
                ),
                previewBar,
                h("div", { class: "bcp-ed-in-row" }, handleIn, displayIn, saveBtn),
                status,
                h("div", { class: "bcp-ed-tabs" }, tabBadges, tabDecos, tabFx, tabNp, tabFrames, tabTheme),
                badgePane,
                decoUi.pane,
                fxUi.pane,
                npUi.pane,
                frameUi.pane,
                themePane,
                hoverNote
            );
            return card;
        };

        const getAuthToken = () => {
            try {
                const authSt = api.stores.get("AuthenticationStore")
                    || api.webpack.findByProps(["getToken"], "getToken", "getId")
                    || api.webpack.find(o => o && typeof o.getToken === "function", 2);
                return (authSt && authSt.getToken && authSt.getToken()) || null;
            } catch { return null; }
        };

        const resolveRealDiscordTag = async (uid, cachedRemoteTag) => {
            if (cachedRemoteTag && typeof cachedRemoteTag === "string") return cachedRemoteTag;
            const prof = getAllProfiles()[uid];
            if (prof && prof.discordTag) return String(prof.discordTag);
            try {
                const US = api.stores.get("UserStore");
                const u = US && US.getUser && US.getUser(uid);
                if (u) {
                    const o = origUserMap.get(u);
                    const rawU = (overrodeHandle.has(u) && o ? o.username : u.username) || "";
                    const rawD = String(u.discriminator || "0");
                    if (rawU) return rawD && rawD !== "0" ? `${rawU}#${rawD}` : rawU;
                }
            } catch { }
            const tok = getAuthToken();
            if (tok) {
                for (const path of [`/api/v9/users/${uid}/profile`, `/api/v9/users/${uid}`]) {
                    try {
                        const res = await fetch(path, { headers: { "Authorization": tok } });
                        if (res.ok) {
                            const d = await res.json();
                            const uObj = (d && d.user) || d;
                            if (uObj && uObj.username) {
                                const dStr = String(uObj.discriminator || "0");
                                return dStr && dStr !== "0" ? `${uObj.username}#${dStr}` : String(uObj.username);
                            }
                        }
                    } catch { }
                }
            }
            return null;
        };

        const sendFriendRequestById = async (targetUid, noteText, remoteTagHint) => {
            const uid = String(targetUid || "").trim();
            const cleanNote = String(noteText || "").trim().slice(0, 120);
            if (!/^\d{15,22}$/.test(uid)) return { ok: false, error: "Invalid Discord user ID." };
            if (uid === myId()) return { ok: false, error: "You cannot send a friend request to yourself." };
            try {
                const RelStore = api.stores.get("RelationshipStore");
                if (RelStore && RelStore.isFriend && RelStore.isFriend(uid)) {
                    return { ok: false, error: "You are already friends with this user." };
                }
                if (RelStore && RelStore.getRelationshipType && RelStore.getRelationshipType(uid) === 4) {
                    return { ok: false, error: "Friend request already sent." };
                }
            } catch { }

            const relActs = api.webpack.findByProps(["sendRequest", "addRelationship"], "addRelationship")
                || api.webpack.find(o => o && typeof o.addRelationship === "function", 3);

            // Preferred path: resolve real Discord username so sendRequest sends POST /users/@me/relationships with { note }
            const discordTag = await resolveRealDiscordTag(uid, remoteTagHint);
            if (discordTag) {
                if (relActs && typeof relActs.sendRequest === "function") {
                    try {
                        await relActs.sendRequest({
                            discordTag,
                            context: { location: "Add Friend" },
                            note: cleanNote || undefined
                        });
                        return { ok: true };
                    } catch (e) {
                        const msg = e && ((e.body && e.body.message) || e.message);
                        if (msg && !/username|not found/i.test(String(msg))) return { ok: false, error: String(msg) };
                    }
                }
                const tok = getAuthToken();
                if (tok) {
                    try {
                        const [uname, disc] = String(discordTag).split("#");
                        const body = { username: uname, discriminator: disc ? parseInt(disc, 10) : null };
                        if (cleanNote) body.note = cleanNote;
                        const res = await fetch("/api/v9/users/@me/relationships", {
                            method: "POST",
                            headers: { "Authorization": tok, "Content-Type": "application/json" },
                            body: JSON.stringify(body)
                        });
                        if (res.ok || res.status === 204) return { ok: true };
                    } catch { }
                }
            }

            // Fallback by userId when Discord username of a stranger cannot be fetched yet
            try {
                if (relActs && typeof relActs.addRelationship === "function") {
                    await relActs.addRelationship({ userId: uid, context: { location: "Add Friend" } });
                    return { ok: true, noteSkipped: !!cleanNote };
                }
            } catch (e) {
                const msg = e && ((e.body && e.body.message) || e.message);
                if (msg) return { ok: false, error: String(msg) };
            }
            const tok = getAuthToken();
            if (!tok) return { ok: false, error: "Discord auth unavailable — try reloading." };
            try {
                const res = await fetch("/api/v9/users/@me/relationships/" + uid, {
                    method: "PUT",
                    headers: { "Authorization": tok, "Content-Type": "application/json" },
                    body: "{}"
                });
                if (res.ok || res.status === 204) return { ok: true, noteSkipped: !!cleanNote };
                let d = null;
                try { d = await res.json(); } catch { }
                return { ok: false, error: (d && d.message) || ("Discord HTTP " + res.status) };
            } catch (e) {
                return { ok: false, error: (e && e.message) || "Failed to send friend request." };
            }
        };

        const resolveSkycordOwner = async rawHandle => {
            const clean = String(rawHandle || "").trim().replace(/^@+/, "");
            if (!clean || !HANDLE_RE.test(clean) || clean.includes("..")) {
                return { ok: false, clean, error: "Handle must be 1–24 chars (a-z, 0-9, _, .)." };
            }
            let uid = findLocalOwner(clean, null);
            let remoteTag = null;
            if (!uid) {
                const res = await checkRemoteHandle(clean);
                if (res && res.owner) uid = String(res.owner);
                if (res && res.discordTag) remoteTag = String(res.discordTag);
            }
            if (!uid) return { ok: false, clean, error: `No Skycord user has claimed "@${clean}".` };
            const prof = getAllProfiles()[uid] || null;
            if (!remoteTag && prof && prof.discordTag) remoteTag = String(prof.discordTag);
            return { ok: true, clean, uid, remoteTag, display: prof && prof.displayName ? `${prof.displayName} (@${clean})` : `@${clean}` };
        };

        const ensureAddFriendByHandle = () => {
            if (location.pathname !== "/channels/@me" && location.pathname !== "/channels/@me/") return;
            const afWrap = document.querySelector('[class*="addFriendInputWrapper_"]');
            if (!afWrap) return;
            const hostForm = afWrap.closest("form") || afWrap.parentElement;
            if (!hostForm || !hostForm.parentElement) return;
            if (hostForm.parentElement.querySelector(".bcp-af-card")) return;

            const card = document.createElement("div");
            card.id = "bcp-af-card";
            card.className = "bcp-af-card";
            card.innerHTML = `
                <div class="bcp-af-head">
                    <div class="bcp-af-title">Add a Friend using Skycord username <span class="bcp-af-pill">Skycord</span></div>
                    <div class="bcp-af-sub">Enter someone's claimed Skycord username (e.g. <code>x</code>)</div>
                </div>
                <div class="bcp-af-row">
                    <input type="text" class="bcp-af-in" placeholder="Enter a Skycord username (e.g. x)..." maxlength="26" />
                    <button type="button" class="bcp-af-btn">Send Friend Request</button>
                </div>
                <div class="bcp-af-note-wrap">
                    <textarea class="bcp-af-note-in" rows="2" maxlength="120" placeholder="Personalize your request (Optional)"></textarea>
                    <span class="bcp-af-note-cnt">120</span>
                </div>
                <div class="bcp-af-note-hint">What you write here will also show up in your DM if you become friends.</div>
                <div class="bcp-af-status"></div>
            `;
            hostForm.insertAdjacentElement("afterend", card);

            const inEl = card.querySelector(".bcp-af-in");
            const btnEl = card.querySelector(".bcp-af-btn");
            const noteEl = card.querySelector(".bcp-af-note-in");
            const noteCnt = card.querySelector(".bcp-af-note-cnt");
            const stEl = card.querySelector(".bcp-af-status");

            const syncNoteCount = () => {
                const rem = Math.max(0, 120 - (noteEl.value || "").length);
                noteCnt.textContent = String(rem);
            };
            noteEl.addEventListener("input", syncNoteCount);
            noteEl.addEventListener("keydown", e => {
                e.stopPropagation();
                if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); }
            });

            const setSt = (msg, cls) => {
                stEl.textContent = msg || "";
                stEl.className = "bcp-af-status" + (cls ? " " + cls : "");
            };

            let busy = false;
            const submit = async () => {
                if (busy) return;
                const val = inEl.value.trim();
                if (!val) { setSt("Type a Skycord username first.", "err"); return; }
                busy = true;
                btnEl.disabled = true;
                setSt("Looking up Skycord username...", "");
                try {
                    const resolved = await resolveSkycordOwner(val);
                    if (!resolved.ok) {
                        setSt(resolved.error, "err");
                        return;
                    }
                    setSt(`Sending request to ${resolved.display}...`, "");
                    const sent = await sendFriendRequestById(resolved.uid, noteEl.value, resolved.remoteTag);
                    if (sent.ok) {
                        setSt(sent.noteSkipped ? `Request sent to ${resolved.display} (note skipped — stranger Discord tag not cached yet).` : `Friend request sent to ${resolved.display}!`, "ok");
                        inEl.value = "";
                        noteEl.value = "";
                        syncNoteCount();
                        try { api.toast(`Friend request sent to ${resolved.display}!`, "#4ade80", 3000); } catch { }
                    } else {
                        setSt(sent.error || "Could not send friend request.", "err");
                    }
                } finally {
                    busy = false;
                    btnEl.disabled = false;
                }
            };

            btnEl.addEventListener("click", submit);
            inEl.addEventListener("keydown", e => {
                e.stopPropagation();
                if (e.key === "Enter") { e.preventDefault(); submit(); }
            });
            inEl.addEventListener("input", () => {
                const clean = inEl.value.trim().replace(/^@+/, "");
                if (!clean) { setSt("", ""); return; }
                const owner = findLocalOwner(clean, null);
                if (owner) {
                    const prof = getAllProfiles()[owner];
                    const name = prof && prof.displayName ? `${prof.displayName} (@${clean})` : `@${clean}`;
                    setSt(`Found Skycord user: ${name}`, "ok");
                } else {
                    setSt("", "");
                }
            });

            // Sync hint if the user types a claimed Skycord handle inside Discord's native Add Friend box
            const nativeIn = afWrap.querySelector("input");
            if (nativeIn && !boundNativeInputs.has(nativeIn)) {
                boundNativeInputs.add(nativeIn);
                let lastAuto = "";
                api.on(nativeIn, "input", () => {
                    const curIn = document.getElementById("bcp-af-card")?.querySelector("input") || inEl;
                    const clean = nativeIn.value.trim().replace(/^@+/, "");
                    if (!clean) {
                        if (curIn.value === lastAuto) { curIn.value = ""; setSt("", ""); }
                        lastAuto = "";
                        return;
                    }
                    const owner = findLocalOwner(clean, null);
                    if (owner && (!curIn.value.trim() || curIn.value === lastAuto)) {
                        lastAuto = clean;
                        curIn.value = clean;
                        curIn.dispatchEvent(new Event("input"));
                    }
                });
            }
        };

        let edMountTimer = 0;
        const ensureProfileSettingsEditor = () => {
            const target = document.querySelector('[class*="profileCustomization_"], [class*="userProfileSettings_"], [class*="customizationSection_"]');
            const host = target && target.parentElement;
            if (!host || host.querySelector(".bcp-ed-card") || edMountTimer) return;
            edMountTimer = setTimeout(() => {
                edMountTimer = 0;
                if (host.isConnected && !host.querySelector(".bcp-ed-card")) host.append(bcpCreateEditor());
            }, 140);
        };

        // ---------- DOM scanner ----------
        const effectiveDisplay = (uid, p) => {
            if (!p) return null;
            if (p.displayName) return p.displayName;
            if (p.handle && !origGlobalOf(uid)) return p.handle;
            return null;
        };

        const boundNativeInputs = new WeakSet();
        let hadChatNameEdits = false;
        const scan = () => {
            if (document.hidden) return;
            const scPanel = document.getElementById("skycord-panel");
            if (scPanel && scPanel.isConnected) return;
            const profiles = getAllProfiles();
            const replaceChat = api.settings.get("replaceChatNames", true) !== false;
            const profKeys = Object.keys(profiles);

            if (profKeys.length || hadChatNameEdits) {
                // Scope profile scanning strictly to active popout layers & profile sidebars (never whole 8,000-node DOM!)
                const profSet = new Set();
                const layerRoots = document.querySelectorAll('[class*="layerContainer_"], aside[class*="profilePanel"], [class*="user-profile-sidebar"], [class*="standardSidebarView_"]');
                for (let li = 0; li < layerRoots.length; li++) {
                    const lr = layerRoots[li];
                    if (lr.matches && lr.matches(PROF_SEL)) profSet.add(lr);
                    const found = lr.querySelectorAll(PROF_SEL);
                    for (let fi = 0; fi < found.length; fi++) profSet.add(found[fi]);
                }
                const profs = [...profSet];
                const innerProfs = profs.length > 1 ? profs.filter(p => !profs.some(o => o !== p && p.contains(o))) : profs;
                for (const prof of innerProfs) {
                    const uid = profileOwnerId(prof);
                    const p = uid && profiles[uid];
                    ensureProfileBadgeRow(prof, (p && Array.isArray(p.badges)) ? p.badges : []);

                    for (const t of prof.querySelectorAll('[class*="userTagUsername_"], [class*="userTagNoNickname_"]')) {
                        if (p && p.handle) {
                            const raw = t.dataset.bcpOrig !== undefined ? t.dataset.bcpOrig : t.textContent;
                            setSafeText(t, (raw.startsWith("@") ? "@" : "") + p.handle);
                        } else {
                            restoreSafeText(t);
                        }
                    }
                    const wantProfDisplay = effectiveDisplay(uid, p);
                    for (const n of prof.querySelectorAll('[class*="nickname_"], [class*="displayName_"]')) {
                        if (wantProfDisplay) setSafeText(n, wantProfDisplay);
                        else restoreSafeText(n);
                    }
                }

                // Fallback: only scan standalone badge rows inside active popout/dialog layers
                if (innerProfs.length) {
                    const activeLayer = document.querySelector('[class*="layerContainer_"] [role="dialog"], [class*="layerContainer_"] [class*="outer_"]');
                    if (activeLayer) {
                        for (const row of activeLayer.querySelectorAll(ROW_SEL)) {
                            if (!isValidBadgeRow(row) || innerProfs.some(pr => pr.contains(row))) continue;
                            const uid = ownerId(row) || profileOwnerId(activeLayer);
                            const p = uid && profiles[uid];
                            appendCustomBadges(row, (p && Array.isArray(p.badges)) ? p.badges : []);
                        }
                    }
                }

                const hasAnyCustomName = replaceChat && profKeys.some(k => {
                    const p = profiles[k];
                    return p && (p.displayName || (p.handle && !origGlobalOf(k)));
                });
                if (hasAnyCustomName || hadChatNameEdits) {
                    hadChatNameEdits = hasAnyCustomName;
                    const chatOl = document.querySelector('ol[data-list-id="chat-messages"]');
                    if (chatOl) {
                        for (const el of chatOl.querySelectorAll('[class*="username_"]')) {
                            if (el.__bcpV === profileVer && (!el.__bcpWant || el.textContent === el.__bcpWant)) continue;
                            el.__bcpV = profileVer;
                            const aid = hasAnyCustomName ? msgAuthorId(el) : null;
                            const p = aid && profiles[aid];
                            const want = effectiveDisplay(aid, p);
                            el.__bcpWant = want || null;
                            if (want) setSafeText(el, want);
                            else restoreSafeText(el);
                        }
                    }
                    const dmNav = document.querySelector('nav[class*="privateChannels_"]');
                    if (dmNav && (dmNav.__bcpV !== profileVer || dmNav.__bcpCnt !== dmNav.childElementCount || !hasAnyCustomName)) {
                        dmNav.__bcpV = profileVer;
                        dmNav.__bcpCnt = dmNav.childElementCount;
                        for (const row of dmNav.querySelectorAll('[class*="channel_"]')) {
                            const nameEl = row.querySelector('[class*="name_"] [class*="overflow_"], [class*="name_"]');
                            if (!nameEl) continue;
                            if (row.__bcpV === profileVer && (!row.__bcpWant || nameEl.textContent === row.__bcpWant)) continue;
                            row.__bcpV = profileVer;
                            const uid = hasAnyCustomName ? ownerId(row) : null;
                            const p = uid && profiles[uid];
                            const want = effectiveDisplay(uid, p);
                            row.__bcpWant = want || null;
                            if (want) setSafeText(nameEl, want);
                            else restoreSafeText(nameEl);
                        }
                    }
                }
            }

            const settingsView = document.querySelector('[class*="standardSidebarView_"]');
            if (settingsView && settingsView.querySelector('[class*="profileCustomization_"], [class*="userProfileSettings_"], [class*="customizationSection_"]')) {
                ensureProfileSettingsEditor();
            }
            if ((location.pathname === "/channels/@me" || location.pathname === "/channels/@me/") && !document.getElementById("bcp-af-card")) {
                ensureAddFriendByHandle();
            }
        };

        refreshCustomProfile = () => { invalidateProfileCache(); applyAllDecorations(); scan(); };
        api.dom.observe(scan, { throttle: 1600 });
        api.on(window, "skycord-ranks", () => { invalidateProfileCache(); applyAllDecorations(); scan(); });
        applyAllDecorations();
        scan();

        const loc = readLocalSelf();
        const me = myId();
        if (me && (loc.handle || loc.badges.length || loc.decoration || loc.nameplate || loc.profileEffect || loc.profileFrame || loc.themeColors)) {
            const remote = window.__skycordRanks?.customProfiles?.[me];
            if (!remote) {
                saveRemoteProfile(loc.handle, loc.badges, {
                    decoration: loc.decoration,
                    nameplate: loc.nameplate,
                    profileEffect: loc.profileEffect,
                    profileFrame: loc.profileFrame,
                    themeColors: loc.themeColors
                });
            }
        }

        api.cleanup(() => {
            if (edMountTimer) { clearTimeout(edMountTimer); edMountTimer = 0; }
            for (const tid of activeTimers) clearTimeout(tid);
            activeTimers.clear();
            bcpSavePending.clear();
            bcpCheckPending.clear();
            refreshCustomProfile = null;
            bcpCreateEditor = null;
            applyAllDecorations(true);
            for (const el of document.querySelectorAll("[data-bcp-orig]")) restoreSafeText(el);
            for (const b of document.querySelectorAll("[data-bcp-badge], .bcp-badges-row, .bcp-ed-card, .bcp-af-card")) b.remove();
        });
    },

    options(api) {
        const { row, toggle, note } = api.ui;
        const editor = bcpCreateEditor
            ? bcpCreateEditor()
            : note("Enable the Custom Profile plugin to edit your username, Discord badges, and decorations.");
        return [
            note("Customize your unique client-sided Skycord username (1–24 chars), Discord badges, and unlocked Discord avatar decorations (also in Discord Settings → Profiles)."),
            editor,
            row("Unlock & show Skycord Discord cosmetics (Free)",
                toggle(api.settings.get("unlockDecorations", true) !== false, v => {
                    api.settings.set("unlockDecorations", v);
                    if (refreshCustomProfile) refreshCustomProfile();
                })),
            row("Show claimed username in chat & DM list too",
                toggle(api.settings.get("replaceChatNames", true) !== false, v => {
                    api.settings.set("replaceChatNames", v);
                    if (refreshCustomProfile) refreshCustomProfile();
                }))
        ];
    }
});
