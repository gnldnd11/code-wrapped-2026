// 캔버스의 DCLogic 을 Preact 클래스 컴포넌트 위에 올린다.
// 캔버스 컴포넌트는 setState·forceUpdate·componentDidMount/WillUnmount/DidUpdate 를 React 처럼 쓰고,
// renderVals() 가 템플릿에 넣을 값 객체를 돌려준다. 여기서는 그 값으로 템플릿 나무를 그리기만 한다.
import { Component, h, Fragment } from 'preact';
import { compileHtml, renderNodes } from './template.js';

/**
 * @param {string} templateHtml
 * @param {() => import('./template.js').TNode[]} [compileTree]  시험에서 파서를 바꿀 때
 */
export function makeDCLogic(templateHtml, compileTree = () => compileHtml(templateHtml)) {
  /** @type {import('./template.js').TNode[] | null} */
  let tree = null;
  return class DCLogic extends Component {
    render() {
      if (!tree) tree = compileTree();
      const self = /** @type {any} */ (this);
      return h(Fragment, null, renderNodes(tree, self.renderVals()));
    }
  };
}
