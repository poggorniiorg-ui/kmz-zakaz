/* Обе версии каталога используют одни данные о наличии. */
(function () {
    'use strict';
    function readJSON(url) {
        return new Promise(function (resolve, reject) {
            var xhr = new XMLHttpRequest();
            xhr.open('GET', url + '?t=' + Date.now());
            xhr.timeout = 8000;
            xhr.onload = function () {
                try {
                    if (xhr.status !== 200) throw new Error('Нет данных о наличии');
                    resolve(JSON.parse(xhr.responseText));
                } catch (error) { reject(error); }
            };
            xhr.onerror = xhr.ontimeout = xhr.onabort = function () {
                reject(new Error('Нет связи для проверки наличия'));
            };
            xhr.send();
        });
    }
    function restore(key) {
        try { return JSON.parse(localStorage.getItem(key)); } catch (error) { return null; }
    }
    function save(key, value) {
        try { localStorage.setItem(key, JSON.stringify(value)); } catch (error) {}
    }
    function validDates(dates) {
        return dates && typeof dates === 'object' && !Array.isArray(dates) &&
            Object.keys(dates).every(function (day) {
                return /^\d{4}-\d\d-\d\d$/.test(day) && Array.isArray(dates[day]) &&
                    dates[day].every(function (name) { return typeof name === 'string'; });
            });
    }
    function start(options) {
        var pending = null;
        var catalogKey = 'kmz_catalogPack';
        var datesKey = 'kmz_phone_stop';
        var current = options.pack;
        function applyCatalog(catalog, fromNetwork) {
            if (!window.KMZ.validCatalog(catalog) || catalog.version < current.version) {
                throw new Error('Устаревший или неполный каталог');
            }
            if (JSON.stringify(catalog) === JSON.stringify(current)) return;
            options.applyCatalog(catalog);
            current = catalog;
            if (fromNetwork) save(catalogKey, catalog);
            options.render();
        }
        function applyDates(dates, fromNetwork) {
            if (!validDates(dates)) throw new Error('Некорректный стоп-лист');
            if (fromNetwork) save(datesKey, dates);
            window.KMZ_STOP_DATA = dates;
            if (options.applyDates()) options.render();
            return dates;
        }
        var stored = restore(catalogKey), dates = restore(datesKey);
        if (stored && window.KMZ.validCatalog(stored) && stored.version >= current.version) applyCatalog(stored, false);
        if (validDates(dates)) applyDates(dates, false);
        function refresh() {
            if (pending) return pending;
            // Обе части обновляются независимо, даже когда один запрос не удался.
            var updates = [
                readJSON(options.base + 'stop.json').then(function (data) {return applyDates(data, true);}),
                readJSON(options.base + 'catalog-update.json').then(function (data) {applyCatalog(data, true);})
            ];
            pending = Promise.all(updates.map(function (p) {
                return p.then(function (value) { return {value: value}; }, function (error) { return {error: error}; });
            })).then(function (results) {
                pending = null;
                if (results[0].error || results[1].error) throw results[0].error || results[1].error;
                return results[0].value;
            });
            return pending;
        }
        function check() {
            if (document.hidden || location.protocol === 'file:') return;
            refresh().then(function () { options.connection(true); }, function () { options.connection(false); });
        }
        document.addEventListener('visibilitychange', check);
        window.addEventListener('online', check);
        window.addEventListener('pageshow', check);
        setInterval(check, 30000);
        check();
        return {refresh: refresh};
    }
    window.KMZStock = {start: start};
})();
