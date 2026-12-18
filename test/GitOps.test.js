import { describe, it, assert } from "vitest";
import GitOps from '../src/GitOps.js';

describe('GitOps', function () {
	
	describe('pAuthor', function () {
		const git = new GitOps('./repo', 'test-repo');
		let fakeDomain = 'fake.example.com';
		git.fakeDomain = fakeDomain;
		function createEntry(author) {
			const history = {dt: '2012-11-02T14:09:30Z', author: author, id: 123, message: 'v1.2.3'};
			return history;
		}

		it('should add fake e-mail', function () {
			let user = `Nux`;
			let history = createEntry(user);
			let result = git.pAuthor(history);
			let expected = `--author="${user} <${user.toLowerCase()}@${fakeDomain}>"`;
			assert.equal(result, expected);

			user = `Johnny`;
			history = createEntry(user);
			result = git.pAuthor(history);
			expected = `--author="${user} <${user.toLowerCase()}@${fakeDomain}>"`;
			assert.equal(result, expected);
		});
		it('should handle whitespace', function () {
			let user = `Some Author Name`;
			let history = createEntry(user);
			let result = git.pAuthor(history);
			let expected = `--author="${user} <some-author-name@${fakeDomain}>"`;
			assert.equal(result, expected);
		});
		it('should remove special', function () {
			let expected = `--author="Some Name <some-name@${fakeDomain}>"`;
			let variants = [
				`Some'Name`,
				`Some@Name`,
				`Some"Name`,
				`Some<Name`,
				`Some>Name`,
				`Some+Name`,
			];
			for (const user of variants) {
				let history = createEntry(user);
				let result = git.pAuthor(history);
				assert.equal(result, expected);
			}
		});
	});

	describe('committerEnv', function () {
		const git = new GitOps('./repo', 'test-repo');
		git.fakeDomain = 'fake.example.com';

		it('should use the wiki author and date', function () {
			const history = {dt: '2012-11-02T14:09:30Z', author: 'Some Author Name', id: 123, message: 'v1.2.3'};
			assert.deepEqual(git.committerEnv(history), {
				GIT_COMMITTER_NAME: 'Some Author Name',
				GIT_COMMITTER_EMAIL: 'some-author-name@fake.example.com',
				GIT_COMMITTER_DATE: '2012-11-02T14:09:30Z',
			});
		});

		it('should handle a missing author', function () {
			const history = {dt: '2012-11-02T14:09:30Z', author: '', id: 123, message: 'v1.2.3'};
			const env = git.committerEnv(history);
			assert.equal(env.GIT_COMMITTER_NAME, '~anon');
			assert.equal(env.GIT_COMMITTER_EMAIL, '~anon@fake.example.com');
		});
	});

	describe('pDate', function () {
		const git = new GitOps('./repo', 'test-repo');
		function createEntry(dt) {
			const history = {dt: dt, author: 'Johnny', id: 123, message: 'v1.2.3'};
			return history;
		}

		it('should format param', function () {
			let dt = '2023-01-22T19:52:05Z';
			let history = createEntry(dt);
			let result = git.pDate(history);
			let expected = `--date='${dt}'`;
			assert.equal(result, expected);
		});
	});
});
// assert.isTrue(loader.history.length > 50);
