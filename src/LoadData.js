import fetch from 'node-fetch';
import fs from 'fs';
import fsa from 'fs/promises';
import HistoryEntry from './HistoryEntry.js';
import GitOps from './GitOps.js';

/**
 * Download page history from a Mediawiki site.
 * 
 * Note! You will need `site` for both stages.
 * Stage 1. Function `load` will download metadata.
 * Stage 2. Function `repoCommit` will download revision contents.
 */
export class LoadData {
	/**
	 * Init.
	 * @param {String} site Domain of the Wiki. 
	 */
	constructor(site='') {
		/** Base, output directory. */
		this.baseDir = 'repo/';
		/** History file. */
		this.historyFile = 'history.json';
		/** Initial URL. */
		this.origin = !site.length ? '' : `https://${site}`;
		/**
		 * Page history.
		 * @type {HistoryEntry[]}
		 */
		this.history = [];
		/** Debug mode. */
		this.debug = false;
		/** Number of revisions to download per request when committing (the Action API allows at most 50). */
		this.revBatchSize = 50;
	}

	/**
	 * Load history entries.
     * 
	 * @param {String} page Page/Article (with namespace).
	 * @param {Object} userOptions Limits.
	 */
	async load(page, userOptions) {
		if (!this.origin.length) {
			throw 'You must set site (or origin) before trying to load.';
		}
		let options = {
			pages: -1,	// no. pages (default - no limit) 
			changes: -1, 	// no. changes (default - no limit)
		};
		Object.assign(options, userOptions);
		
		let url = `${this.origin}/w/rest.php/v1/page/${encodeURIComponent(page)}/history`;
		let count = 0;
		do {
			const data = await this.fetchWithRetry(url);
			url = this.loadPage(data);

			// page limit (batches limit)
			if (options.pages > 0) {
				count++;
				if (count >= options.pages) {
					break;
				}
			}
			// changes limit
			if (options.changes > 0) {
				if (this.history.length >= options.changes) {
					let deleteCount = this.history.length - options.changes;
					this.history.splice(-deleteCount, deleteCount);
					break;
				}
			}
		} while (url)
	}

	/** History info. */
	info() {
		console.log('Revision count:', this.history.length);
		const first = this.history[this.history.length - 1];
		const last = this.history[0];
		console.log('First edit:', first);
		console.log('Last edit:', last);
	}

	/**
	 * Load page.
	 * @private
	 * 
	 * Typically the page would have 20 entries.
	 * 
	 * Example start url:
	 * https://en.wikipedia.org/w/rest.php/v1/page/Agapanthus/history
	 * 
	 * @param {Object} data Parsed JSON of the history page.
	 * @returns Next URL.
	 */
	loadPage(data) {
		// empty
		if (!data?.revisions?.length) {
			console.warn('no data', data);
			return false;
		}

		if (this.debug)
			console.log(data.revisions.length, data.older);

		for (const revision of data.revisions) {
			const entry = new HistoryEntry(revision);
			this.history.push(entry);
			if (this.debug)
				console.log(entry);
		}

		return data.older;
	}

	/**
	 * Load full revision data.
	 * @private
	 * 
	 * Example url:
	 * https://en.wikipedia.org/w/rest.php/v1/revision/764138197
	 * 
	 * @param {Number} id Revision ID.
	 * @returns Revision data.
	 */
	async loadRev(id) {
		if (!this.origin.length) {
			throw 'You must set site (or origin) to load revsion content.';
		}
		let url = `${this.origin}/w/rest.php/v1/revision/${id}`;
		const data = await this.fetchWithRetry(url);

		if (this.debug)
			console.log('loadRev: ', data.timestamp, data.page.title, data.user.name);

		return data.source;
	}

	/**
	 * Load full revision data for many revisions at once.
	 * @private
	 * 
	 * Uses the Action API, which accepts up to 50 revision IDs per request. If the contents are too big for one response, the API returns part of them with a `continue` value, and this fetches the rest.
	 * 
	 * Example url:
	 * https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&prop=revisions&rvprop=ids%7Ccontent&rvslots=main&revids=764138197%7C764138198
	 * 
	 * @param {Number[]} ids Revision IDs (at most 50).
	 * @returns {Promise<Map<Number, String|false>>} Content by revision ID; false when a revision is not available (removed or hidden).
	 */
	async loadRevBatch(ids) {
		if (!this.origin.length) {
			throw 'You must set site (or origin) to load revsion content.';
		}
		const contents = new Map();
		for (const id of ids) {
			contents.set(id, false);
		}
		let cont = {};
		do {
			const params = new URLSearchParams({
				action: 'query',
				format: 'json',
				formatversion: '2',
				prop: 'revisions',
				rvprop: 'ids|content',
				rvslots: 'main',
				revids: ids.join('|'),
				...cont,
			});
			const data = await this.fetchWithRetry(`${this.origin}/w/api.php?${params}`);
			if (data.error) {
				throw new Error(`API error: ${data.error.code}: ${data.error.info}`);
			}
			for (const page of data.query?.pages ?? []) {
				for (const revision of page.revisions ?? []) {
					// content is missing for hidden (revision-deleted) revisions
					const content = revision.slots?.main?.content;
					if (typeof content === 'string' && contents.has(revision.revid)) {
						contents.set(revision.revid, content);
					}
				}
			}
			if (this.debug)
				console.log('loadRevBatch: %d ids, continue:', ids.length, data.continue);
			cont = data.continue;
		} while (cont);

		return contents;
	}

	/**
	 * Fetch wikimedia API with retries.
	 * @private
	 * @param {string} url WMF site url.
	 * @param {number} retries [5].
	 * @returns 
	 */
	async fetchWithRetry(url, retries = 5) {
		for (let attempt = 0; attempt <= retries; attempt++) {
			// UA required for WMF wikis: https://foundation.wikimedia.org/wiki/Policy:Wikimedia_Foundation_User-Agent_Policy
			const response = await fetch(url, {
				headers: new Headers( {
					'User-Agent': 'Wiki2Git/1.5 (https://en.wikipedia.org/wiki/Wikipedia:Wiki-to-Git)'
				} )
			});

			if (response.status !== 429) {
				if (!response.ok) {
					throw new Error(`HTTP ${response.status}`);
				}

				return response.json();
			}

			// Retry-After is in seconds
			let retryAfterHeader = response.headers.get('Retry-After');
			let retryAfter = Number(retryAfterHeader) || 5;
			retryAfter += (attempt * 2);

			console.warn(`Rate limited. Waiting ${retryAfter}s...`);

			await new Promise(resolve => {
				setTimeout(resolve, retryAfter * 1000);
			});
		}

		throw new Error('Too many retries');
	}

	/**
	 * Load and save revision as a file.
	 * @private
	 * 
	 * @param {Number} id Revision ID.
	 * @param {String} dstFile Destionation path.
	 * @returns Revision data.
	 */
	async saveRev(id, dstFile) {
		const data = await this.loadRev(id);
		if (this.debug)
			console.log('saveRev (%d): %s', data?.length || 0, dstFile);
		if (!data) {
			return false;
		}
		await fsa.writeFile(dstFile, data);
		return data;
	}

	/**
	 * PoC: load content.
	 * 
	 * TODO: Later probably load rev, save and commit.
	 * Maybe do separately from loading history 
	 * to allow creating history JSON in different ways later...
	 * Someone might want to merge history of two pages I guess...
	 */
	async poc() {
		const first = this.history[this.history.length - 1];
		const last = this.history[0];
		const dir = this.baseDir;
		this.prepareDir();
		await Promise.all([
			this.saveRev(first.id, dir + '1st.tex'),
			this.saveRev(last.id, dir + 'last.tex'),
		]);
	}

	/**
	 * Init repo.
	 * 
	 * Skip this if repo already exists 
	 * and you are just creating a history of a new file.
	 */
	async repoCreate(repoName) {
		if (!this.history.length) {
			throw 'Load (or read) history first';
		}
		if (this.isGitDir(repoName)) {
			console.log('Already exists.');
			return;
		}
		this.prepareDir();
		const git = new GitOps(this.baseDir, repoName);
		await git.create();
	}

	/** @private Sort history from oldest. */
	sortHistory() {
		this.history.sort((a, b) => {
			let d_a = new Date(a.dt);
			let d_b = new Date(b.dt);
			return d_a.getTime() - d_b.getTime();
		});
	}

	/**
	 * Commit file history into the repo.
	 * 
	 * Load rev, save and commit.
	 * This is separate from loading historyon purpose.
	 * Use `saveHistory` after initial load and then `readHistory`.
	 * You can manipulatedsaved JSON in between or merge two files as one.
	 */
	async repoCommit(repoName, filename) {
		if (!this.history.length) {
			throw 'Load (or read) history first';
		}
		const git = new GitOps(this.baseDir, repoName);

		const dstFile = this.baseDir + repoName + '/' + filename;
		this.sortHistory();
		const total = this.history.length;
		for (let start = 0; start < total; start += this.revBatchSize) {
			const batch = this.history.slice(start, start + this.revBatchSize);
			console.log('Downloading revisions %d-%d of %d...', start + 1, start + batch.length, total);
			const contents = await this.loadRevBatch(batch.map(history => history.id));
			for (const history of batch) {
				const data = contents.get(history.id);
				if (!data) {
					console.warn('[WARNING] Revision %d (%s) is not available for »%s« (removed?). Skipping that revision.', history.id, history.dt, filename);
					continue;
				}
				await fsa.writeFile(dstFile, data);
				await git.addAll();
				await git.commit(history);
			}
		}
	}

	/**
	 * Preare base directory.
	 * @private
	 */
	prepareDir() {
		const dir = this.baseDir;
		if (!fs.existsSync(dir)){
			fs.mkdirSync(dir);
		}
	}
	/**
	 * @private Is the base dir a git repo already?
	 */
	isGitDir(repoName) {
		const dir = this.baseDir + repoName + '/.git';
		if (fs.existsSync(dir)){
			return true;
		}
		return false;
	}

	/**
	 * Save history as a file.
	 */
	async saveHistory(historyFile='', info=false) {
		if (!historyFile.length) {
			historyFile = this.historyFile;
		}
		this.prepareDir();
		const dir = this.baseDir;
		const dstFile = dir + historyFile;
		const data = JSON.stringify(this.history, null, '\t');
		await fsa.writeFile(dstFile, data);
		if (info) {
			console.log('Saved history data to:', historyFile);
		}
		return data;
	}

	/**
	 * Read history from a file.
	 */
	async readHistory(historyFile='') {
		if (!historyFile.length) {
			historyFile = this.historyFile;
		}
		const dir = this.baseDir;
		const file = dir + historyFile;
		const rawJson = await fsa.readFile(file, 'utf8');
		let rawArray = JSON.parse(rawJson);
		let history = [];
		for (const rev of rawArray) {
			const entry = HistoryEntry.recreate(rev);
			history.push(entry);
		}
		this.history = history;
		return this.history;
	}
}
