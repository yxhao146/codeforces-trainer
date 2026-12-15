import test from 'node:test';
import assert from 'node:assert/strict';
import { hasUnsavedSourceContent, selectSubmissionDocument, textLanguageForSubmission } from '../src/services/sourceEditor';

const document = (name: string, isClosed = false) => ({ name, isClosed });

test('新建源码编辑器时使用提交语言对应的 VS Code 语言', () => {
  assert.equal(textLanguageForSubmission('54'), 'cpp');
  assert.equal(textLanguageForSubmission('89'), 'cpp');
  assert.equal(textLanguageForSubmission('61'), 'cpp');
  assert.equal(textLanguageForSubmission('73'), 'python');
  assert.equal(textLanguageForSubmission('65'), 'python');
  assert.equal(textLanguageForSubmission('87'), 'java');
  assert.equal(textLanguageForSubmission('unknown'), 'cpp');
});

test('题面提交优先选择右侧当前文档', () => {
  const right = document('right.cpp');
  const bound = document('bound.cpp');
  assert.equal(selectSubmissionDocument(right, bound), right);
});

test('右侧没有可用文档时回退到题面绑定文档', () => {
  const bound = document('bound.cpp');
  assert.equal(selectSubmissionDocument(undefined, bound), bound);
  assert.equal(selectSubmissionDocument(document('closed.cpp', true), bound), bound);
});

test('右侧和绑定文档均不可用时拒绝提交', () => {
  assert.equal(selectSubmissionDocument(undefined, undefined), undefined);
  assert.equal(selectSubmissionDocument(undefined, document('closed.cpp', true)), undefined);
});


test('有实际内容的未保存修改必须保留', () => {
  assert.equal(hasUnsavedSourceContent({ isDirty: true, getText: () => 'int main() {}' }), true);
});

test('干净文档和无内容空白文档可以联动关闭', () => {
  assert.equal(hasUnsavedSourceContent({ isDirty: false, getText: () => 'int main() {}' }), false);
  assert.equal(hasUnsavedSourceContent({ isDirty: true, getText: () => '' }), false);
  assert.equal(hasUnsavedSourceContent({ isDirty: true, getText: () => '  \n\t' }), false);
});
