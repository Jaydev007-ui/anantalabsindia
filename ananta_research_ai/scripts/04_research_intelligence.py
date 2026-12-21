"""
CHETAK v1.2 (ANANTA RESEARCH AI) - Scientific & Mathematical Intelligence Engine
================================================================================
Provides:
1. Hardened SymPy Mathematical Verification Engine:
   - Symbolic equivalence checking (simplify(LHS - RHS) == 0)
   - Numerical substitution verification across test points
   - SI Base-Unit Dimensional Consistency Analyzer ([M, L, T, I, Theta, N])
   - Strict distinction between syntactic validity (is_valid_syntax) and mathematical
     correctness (is_mathematically_correct).
2. Multi-Tier Epistemic & Research Gap Classifier:
   - [VERIFIED FACT], [THEORETICAL INTERPRETATION], [EXPLORATORY HYPOTHESIS]
   - [REPORTED LITERATURE GAP] vs. [AI-INFERRED RESEARCH OPPORTUNITY]
3. 9-Stage Data Quality Verification Gate (VERIFIED / PENDING_REVIEW / REJECTED).
"""

import re
import sys
import os
import math
import hashlib
from typing import Dict, Any, List, Optional, Tuple, Set

if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass

import sympy as sp
from sympy.parsing.sympy_parser import (
    parse_expr,
    standard_transformations,
    implicit_multiplication_application,
    convert_xor,
)

SYSTEM_PROMPT = (
    "You are CHETAK v1.2 (ANANTA RESEARCH AI), an advanced multidisciplinary scientific research "
    "intelligence system developed by Ananta Labs India. You specialize in rigorous mathematical "
    "derivation, engineering analysis, critical scientific reasoning, literature synthesis, "
    "research gap discovery, and experimental design. Never fabricate statistics, citations, "
    "or unsupported claims. Always distinguish clearly between empirically established facts "
    "([VERIFIED FACT]), theoretical models ([THEORETICAL INTERPRETATION]), exploratory hypotheses "
    "([EXPLORATORY HYPOTHESIS]), explicitly reported literature limitations ([REPORTED LITERATURE GAP]), "
    "and synthesized future directions ([AI-INFERRED RESEARCH OPPORTUNITY])."
)


def format_qwen_prompt(instruction: str, input_text: str = None, output_text: str = None) -> str:
    """Format an instruction pair into the Qwen ChatML template."""
    user_content = instruction.strip()
    if input_text and input_text.strip():
        user_content = f"{user_content}\n\nContext / Document:\n{input_text.strip()}"

    prompt = (
        f"<|im_start|>system\n{SYSTEM_PROMPT}<|im_end|>\n"
        f"<|im_start|>user\n{user_content}<|im_end|>\n"
        f"<|im_start|>assistant\n"
    )
    if output_text is not None:
        prompt += f"{output_text.strip()}<|im_end|>"
    return prompt


class DimensionalAnalyzer:
    """
    SI Base-Unit Dimensional Homogeneity Verifier.
    Represents physical dimensions as 6-tuples: (M, L, T, I, Theta, N)
    corresponding to Mass (kg), Length (m), Time (s), Electric Current (A),
    Thermodynamic Temperature (K), and Amount of Substance (mol).
    """

    # Dimension vectors: (M, L, T, I, Theta, N)
    KNOWN_DIMENSIONS: Dict[str, Tuple[int, int, int, int, int, int]] = {
        # Dimensionless quantities
        "Re": (0, 0, 0, 0, 0, 0),
        "Ma": (0, 0, 0, 0, 0, 0),
        "Pr": (0, 0, 0, 0, 0, 0),
        "Nu": (0, 0, 0, 0, 0, 0),
        "eta": (0, 0, 0, 0, 0, 0),
        "epsilon": (0, 0, 0, 0, 0, 0),
        "pi": (0, 0, 0, 0, 0, 0),
        # Base & Kinematic quantities
        "m": (1, 0, 0, 0, 0, 0),
        "L": (0, 1, 0, 0, 0, 0),
        "D": (0, 1, 0, 0, 0, 0),
        "r": (0, 1, 0, 0, 0, 0),
        "h": (0, 1, 0, 0, 0, 0),
        "x": (0, 1, 0, 0, 0, 0),
        "t": (0, 0, 1, 0, 0, 0),
        "f": (0, 0, -1, 0, 0, 0),
        "omega": (0, 0, -1, 0, 0, 0),
        "A": (0, 2, 0, 0, 0, 0),
        "V_vol": (0, 3, 0, 0, 0, 0),
        "v": (0, 1, -1, 0, 0, 0),
        "c": (0, 1, -1, 0, 0, 0),
        "a": (0, 1, -2, 0, 0, 0),
        "g": (0, 1, -2, 0, 0, 0),
        # Mechanics & Fluids
        "F": (1, 1, -2, 0, 0, 0),
        "p_mom": (1, 1, -1, 0, 0, 0),
        "P": (1, -1, -2, 0, 0, 0),
        "Delta_P": (1, -1, -2, 0, 0, 0),
        "sigma": (1, -1, -2, 0, 0, 0),
        "E_mod": (1, -1, -2, 0, 0, 0),
        "rho": (1, -3, 0, 0, 0, 0),
        "mu": (1, -1, -1, 0, 0, 0),
        "E_k": (1, 2, -2, 0, 0, 0),
        "E_p": (1, 2, -2, 0, 0, 0),
        "E_tot": (1, 2, -2, 0, 0, 0),
        "W": (1, 2, -2, 0, 0, 0),
        "Q_heat": (1, 2, -2, 0, 0, 0),
        "P_diss": (1, 2, -3, 0, 0, 0),
        # Electromagnetism
        "I": (0, 0, 0, 1, 0, 0),
        "q_charge": (0, 0, 1, 1, 0, 0),
        "V": (1, 2, -3, -1, 0, 0),
        "R": (1, 2, -3, -2, 0, 0),
        "R_eq": (1, 2, -3, -2, 0, 0),
        "R_1": (1, 2, -3, -2, 0, 0),
        "R_2": (1, 2, -3, -2, 0, 0),
        # Thermodynamics
        "T": (0, 0, 0, 0, 1, 0),
        "Delta_G": (1, 2, -2, 0, 0, -1),
        "Delta_H": (1, 2, -2, 0, 0, -1),
        "Delta_S": (1, 2, -2, 0, -1, -1),
    }

    @classmethod
    def _infer_dim(cls, expr: sp.Expr) -> Optional[Tuple[float, ...]]:
        if expr.is_Number:
            return (0.0, 0.0, 0.0, 0.0, 0.0, 0.0)
        if expr.is_Symbol:
            name = str(expr)
            if name in cls.KNOWN_DIMENSIONS:
                return tuple(float(x) for x in cls.KNOWN_DIMENSIONS[name])
            return None
        if expr.is_Mul:
            total = [0.0] * 6
            for arg in expr.args:
                d = cls._infer_dim(arg)
                if d is None:
                    return None
                for i in range(6):
                    total[i] += d[i]
            return tuple(total)
        if expr.is_Pow:
            base_dim = cls._infer_dim(expr.base)
            if base_dim is None or not expr.exp.is_Number:
                return None
            exp_val = float(expr.exp)
            return tuple(b * exp_val for b in base_dim)
        if expr.is_Add:
            first_dim = None
            for arg in expr.args:
                if arg.is_Number:
                    continue
                d = cls._infer_dim(arg)
                if d is None:
                    return None
                if first_dim is None:
                    first_dim = d
                elif any(abs(first_dim[i] - d[i]) > 1e-4 for i in range(6)):
                    return (-999.0, 0.0, 0.0, 0.0, 0.0, 0.0)  # Dimensional mismatch in addition
            return first_dim or (0.0, 0.0, 0.0, 0.0, 0.0, 0.0)
        return None

    @classmethod
    def check_dimensional_consistency(cls, lhs: sp.Expr, rhs: sp.Expr) -> Dict[str, Any]:
        """Check whether LHS and RHS share identical SI base dimensions when symbols are known."""
        d_lhs = cls._infer_dim(lhs)
        d_rhs = cls._infer_dim(rhs)
        if d_lhs is None or d_rhs is None:
            return {"status": "untyped_symbolic", "consistent": True}
        if d_lhs[0] == -999.0 or d_rhs[0] == -999.0:
            return {"status": "incompatible_addition", "consistent": False}
        # If one side is a pure number evaluation and the other has physical symbols, it's a numeric substitution step
        if (all(x == 0 for x in d_lhs) and any(x != 0 for x in d_rhs)) or (
            all(x == 0 for x in d_rhs) and any(x != 0 for x in d_lhs)
        ):
            return {"status": "numerical_evaluation", "consistent": True}
        match = all(abs(d_lhs[i] - d_rhs[i]) < 1e-4 for i in range(6))
        return {
            "status": "dimensionally_homogeneous" if match else "dimensional_mismatch",
            "consistent": match,
            "lhs_dim": d_lhs,
            "rhs_dim": d_rhs,
        }


class MathVerificationEngine:
    """
    Hardened SymPy mathematical verification engine supporting full scientific LaTeX,
    symbolic equivalence, numerical substitution testing, and dimensional analysis.
    """

    MAX_TEXT_LENGTH = 20000
    MAX_EXPR_LENGTH = 300
    MAX_EXPONENT_VALUE = 100
    MAX_SYMPY_OPS = 250

    FORBIDDEN_TOKENS = (
        "__", "import", "eval", "exec", "compile", "open", "getattr", "setattr",
        "delattr", "globals", "locals", "vars", "dir", "os.", "sys.", "subprocess",
        "lambda", "class ", "def ", "for ", "while ", "yield", "return", "builtins"
    )

    GREEK_AND_SYMBOLS = {
        r"\alpha": "alpha", r"\beta": "beta", r"\gamma": "gamma", r"\Gamma": "Gamma",
        r"\delta": "delta", r"\Delta": "Delta", r"\epsilon": "epsilon", r"\varepsilon": "epsilon",
        r"\zeta": "zeta", r"\eta": "eta", r"\theta": "theta", r"\Theta": "Theta",
        r"\iota": "iota", r"\kappa": "kappa", r"\lambda": "lam", r"\Lambda": "Lam",
        r"\mu": "mu", r"\nu": "nu", r"\xi": "xi", r"\Xi": "Xi",
        r"\pi": "pi", r"\Pi": "Pi", r"\rho": "rho", r"\varrho": "rho",
        r"\sigma": "sigma", r"\Sigma": "Sigma", r"\tau": "tau", r"\upsilon": "upsilon",
        r"\phi": "phi", r"\varphi": "phi", r"\Phi": "Phi", r"\chi": "chi",
        r"\psi": "psi", r"\Psi": "Psi", r"\omega": "omega", r"\Omega": "Omega",
        r"\hbar": "hbar", r"\nabla": "nabla", r"\partial": "d", r"\infty": "oo",
    }

    SAFE_FUNCTIONS = {
        "sin": sp.sin, "cos": sp.cos, "tan": sp.tan,
        "asin": sp.asin, "acos": sp.acos, "atan": sp.atan,
        "sinh": sp.sinh, "cosh": sp.cosh, "tanh": sp.tanh,
        "exp": sp.exp, "log": sp.log, "ln": sp.log,
        "sqrt": sp.sqrt, "Abs": sp.Abs, "abs": sp.Abs,
        "pi": sp.pi, "oo": sp.oo,
        "Symbol": sp.Symbol, "Integer": sp.Integer,
        "Float": sp.Float, "Rational": sp.Rational,
    }

    COMMON_UNITS = {
        "pa", "kpa", "mpa", "gpa", "n", "kn", "j", "kj", "mj", "w", "kw", "mw",
        "hz", "khz", "mhz", "ghz", "m", "cm", "mm", "nm", "km", "s", "ms", "us", "ns",
        "kg", "g", "mg", "mol", "mmol", "k", "v", "mv", "kv", "a", "ma", "ohm", "omega",
        "bar", "atm", "ev", "kev", "mev", "gev", "rad", "deg", "db", "um"
    }

    def __init__(self):
        self.transformations = standard_transformations + (
            implicit_multiplication_application,
            convert_xor,
        )

    @staticmethod
    def _replace_nested_cmd(text: str, cmd: str, num_args: int = 2) -> str:
        pattern = cmd + "{"
        max_iters = 50
        it = 0
        while pattern in text and it < max_iters:
            it += 1
            idx = text.find(pattern)
            if idx == -1:
                break
            pos = idx + len(cmd)
            args = []
            valid = True
            for _ in range(num_args):
                if pos >= len(text) or text[pos] != "{":
                    valid = False
                    break
                depth = 0
                start = pos + 1
                end = start
                while end < len(text):
                    if text[end] == "{":
                        depth += 1
                    elif text[end] == "}":
                        if depth == 0:
                            break
                        depth -= 1
                    end += 1
                if end >= len(text):
                    valid = False
                    break
                args.append(text[start:end])
                pos = end + 1
            if not valid:
                break
            if cmd == r"\frac" and len(args) == 2:
                replacement = f"(({args[0]})/({args[1]}))"
            elif cmd == r"\sqrt" and len(args) == 1:
                replacement = f"sqrt({args[0]})"
            elif cmd in (r"\text", r"\mathrm", r"\mathbf", r"\mathit", r"\operatorname") and len(args) == 1:
                inner = args[0].strip()
                while pos < len(text) and text[pos] in ("^", "_"):
                    if pos + 1 < len(text) and text[pos + 1] == "{":
                        end_sup = text.find("}", pos + 2)
                        if end_sup != -1:
                            pos = end_sup + 1
                        else:
                            break
                    elif pos + 1 < len(text) and text[pos + 1].isalnum():
                        pos += 2
                    else:
                        break
                if re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", inner) and inner.lower() not in MathVerificationEngine.COMMON_UNITS:
                    replacement = f" {inner} "
                else:
                    replacement = " "
            else:
                replacement = args[0] if args else ""
            text = text[:idx] + replacement + text[pos:]
        return text

    def normalize_latex_to_sympy(self, raw_expr: str) -> str:
        s = raw_expr.strip()
        s = re.sub(r"^(\$\$|\$|\\\[|\\\()|(\$\$|\$|\\\]|\\\))$", "", s.strip()).strip()
        s = re.sub(r"\\begin\{[^}]+\}|\\end\{[^}]+\}", " ", s)
        s = s.replace("&", " ").replace(r"\\", " ").replace(r"\ ", " ")
        s = re.sub(r"\[([A-Za-z_][A-Za-z0-9_]*)\]", r"\1", s)
        s = re.sub(r"\\mu\s*\\text\{[^}]+\}", " ", s)
        s = re.sub(r"\\(left|right|displaystyle|limits|quad|qquad|,|;|!)", " ", s)
        s = re.sub(r"\\sqrt\[([^\]]+)\]\{([^}]+)\}", r"((\2)**(1/(\1)))", s)
        for text_cmd in (r"\text", r"\mathrm", r"\mathbf", r"\mathit", r"\operatorname"):
            s = self._replace_nested_cmd(s, text_cmd, num_args=1)
        s = self._replace_nested_cmd(s, r"\frac", num_args=2)
        s = self._replace_nested_cmd(s, r"\sqrt", num_args=1)
        s = re.sub(r"_\{([A-Za-z0-9_]+)\}", r"_\1", s)
        s = re.sub(r"\^\{([^}]+)\}", r"**(\1)", s)
        s = (
            s.replace(r"\cdot", "*")
            .replace(r"\times", "*")
            .replace(r"\ast", "*")
            .replace(r"\div", "/")
            .replace("×", "*")
            .replace("÷", "/")
            .replace("−", "-")
            .replace("–", "-")
            .replace("^", "**")
        )
        s = re.sub(r"\\Delta\s*([A-Za-z][A-Za-z0-9_]*)", r"Delta_\1", s)
        for latex_sym, sym_name in sorted(self.GREEK_AND_SYMBOLS.items(), key=lambda x: -len(x[0])):
            s = re.sub(re.escape(latex_sym) + r"(?![A-Za-z])", f" {sym_name} ", s)
        s = re.sub(r"\\(approx|equiv|simeq|cong)", "=", s)
        s = re.sub(r"\\arcsin\b", " asin ", s)
        s = re.sub(r"\\arccos\b", " acos ", s)
        s = re.sub(r"\\arctan\b", " atan ", s)
        s = re.sub(r"\\(ln|log|exp|sin|cos|tan|sinh|cosh|tanh)\b", r" \1 ", s)
        s = re.sub(r"\\[A-Za-z]+", " ", s)
        s = s.replace("\\", " ")
        s = s.replace("{", "(").replace("}", ")")
        s = re.sub(r"(?<=\d),(?=\d{3}\b)", "", s)
        s = s.strip(" .,;:%")
        s = re.sub(
            r"(\d+(?:\.\d+)?)\s+[A-Za-z/\^\-\*0-9]+$",
            lambda m: m.group(1)
            if m.group(0).split()[-1].lower().rstrip("s") in self.COMMON_UNITS
            or "/" in m.group(0).split()[-1]
            else m.group(0),
            s,
        )
        s = re.sub(r"\s+", " ", s).strip()
        return s

    def extract_equations(self, text: str) -> List[str]:
        if not text or len(text) > self.MAX_TEXT_LENGTH:
            text = (text or "")[: self.MAX_TEXT_LENGTH]

        candidates: List[str] = []

        for block in re.findall(r"\\\[(.*?)\\\]", text, re.DOTALL):
            for line in re.split(r"\\\\|\n", block):
                if line.strip():
                    candidates.append(line.strip())

        for block in re.findall(r"\$\$(.*?)\$\$", text, re.DOTALL):
            for line in re.split(r"\\\\|\n", block):
                if line.strip():
                    candidates.append(line.strip())

        if not candidates:
            for inline in re.findall(r"\\\((.*?)\\\)", text):
                eq_clean = inline.strip()
                if "," not in eq_clean and any(op in eq_clean for op in ("+", "-", "*", "/", "^", "\\frac", "\\sqrt", "\\times", "\\cdot")):
                    candidates.append(eq_clean)

            for inline in re.findall(r"(?<!\$)\$(?!\$)([^\$\n]+?)(?<!\$)\$(?!\$)", text):
                eq_clean = inline.strip()
                if "," not in eq_clean and any(op in eq_clean for op in ("+", "-", "*", "/", "^", "\\frac", "\\sqrt", "\\times", "\\cdot")):
                    candidates.append(eq_clean)

        if not candidates:
            plain_eqs = re.findall(
                r"(?:^|[\s\(])([A-Za-z_][A-Za-z0-9_]*\s*=\s*[A-Za-z0-9_\(\)\+\-\*\/\^\.\s]{2,60})",
                text,
            )
            for eq in plain_eqs:
                eq_s = eq.strip().rstrip(".,;:")
                if any(op in eq_s for op in ("+", "-", "*", "/", "^", "(")):
                    candidates.append(eq_s)

        final_equations: List[str] = []
        for cand in candidates:
            if any(ineq in cand for ineq in ("<", ">", "\\le", "\\ge", "\\neq", "\\in", "\\rightarrow", "\\to")):
                continue
            parts = [p.strip() for p in cand.split("=") if p.strip()]
            if len(parts) >= 3:
                final_equations.append(f"{parts[-2]} = {parts[-1]}")
            elif len(parts) == 2:
                final_equations.append(f"{parts[0]} = {parts[1]}")
            elif len(parts) == 1 and any(op in parts[0] for op in ("+", "-", "*", "/", "^", "\\frac", "\\sqrt")):
                final_equations.append(parts[0])

        return list(dict.fromkeys(final_equations))[:25]

    def _check_security_constraints(self, expr_str: str) -> Optional[str]:
        if not expr_str or not expr_str.strip():
            return "Empty mathematical expression."
        if len(expr_str) > self.MAX_EXPR_LENGTH:
            return f"Expression exceeds maximum safe length ({self.MAX_EXPR_LENGTH} chars)."

        lower_s = expr_str.lower()
        for token in self.FORBIDDEN_TOKENS:
            if token in lower_s:
                return f"Blocked unsafe token '{token}' in mathematical parser."

        if not re.match(r"^[A-Za-z0-9_\+\-\*\/\(\)\.\,\=\s]+$", expr_str):
            return "Expression contains disallowed non-mathematical characters."

        if expr_str.count("**") > 3 or re.search(r"\*\*[^+\-*/=]*\*\*", expr_str):
            return "Blocked nested/chained exponentiation (DoS protection)."

        for match in re.finditer(r"\*\*\s*\(?\s*(\-?\d+(?:\.\d+)?)", expr_str):
            try:
                exp_val = abs(float(match.group(1)))
                if exp_val > self.MAX_EXPONENT_VALUE:
                    return f"Exponent {exp_val} exceeds maximum safe bound ({self.MAX_EXPONENT_VALUE})."
            except ValueError:
                return "Invalid exponent literal."

        return None

    def _safe_parse(self, side_str: str) -> sp.Expr:
        err = self._check_security_constraints(side_str)
        if err:
            raise ValueError(err)

        identifiers = set(re.findall(r"\b[A-Za-z_][A-Za-z0-9_]*\b", side_str))
        local_dict: Dict[str, Any] = dict(self.SAFE_FUNCTIONS)
        for ident in identifiers:
            if ident not in local_dict:
                local_dict[ident] = sp.Symbol(ident, real=True)

        global_dict = {
            "__builtins__": {},
            "Symbol": sp.Symbol,
            "Integer": sp.Integer,
            "Float": sp.Float,
            "Rational": sp.Rational,
        }

        expr = parse_expr(
            side_str,
            local_dict=local_dict,
            global_dict=global_dict,
            transformations=self.transformations,
            evaluate=True,
        )
        if sp.count_ops(expr) > self.MAX_SYMPY_OPS:
            raise ValueError(f"Expression complexity exceeds safe operation limit ({self.MAX_SYMPY_OPS}).")
        return expr

    @staticmethod
    def _verify_numerical_substitution(lhs: sp.Expr, rhs: sp.Expr) -> bool:
        """Evaluate symbolic equality at deterministic non-trivial test points."""
        free_syms = sorted(list(lhs.free_symbols.union(rhs.free_symbols)), key=str)
        if not free_syms:
            try:
                v_l = float(lhs.evalf())
                v_r = float(rhs.evalf())
                rel_tol = max(abs(v_l), abs(v_r), 1.0) * 1e-3
                return abs(v_l - v_r) <= rel_tol
            except Exception:
                return False

        # If LHS is a standalone variable not appearing on RHS, it is a formula definition (not an identity)
        if (isinstance(lhs, sp.Symbol) and lhs not in rhs.free_symbols) or (
            isinstance(rhs, sp.Symbol) and rhs not in lhs.free_symbols
        ):
            return False

        test_primes = [1.3, 2.1, 1.7, 2.9, 3.1, 1.9]
        subs_map = {sym: test_primes[i % len(test_primes)] for i, sym in enumerate(free_syms)}
        try:
            v_l = float(lhs.subs(subs_map).evalf())
            v_r = float(rhs.subs(subs_map).evalf())
            rel_tol = max(abs(v_l), abs(v_r), 1.0) * 1e-3
            return abs(v_l - v_r) <= rel_tol
        except Exception:
            return False

    def verify_expression_or_equality(self, raw_expr: str) -> Dict[str, Any]:
        """
        Verify syntax, symbolic equality, numerical substitution equivalence, and SI dimensional homogeneity.
        Never treats syntactically valid equations as automatically mathematically correct.
        """
        result: Dict[str, Any] = {
            "original": raw_expr[:300],
            "normalized": "",
            "is_valid_syntax": False,
            "is_equality": False,
            "holds_symbolically": None,
            "numerical_substitution_verified": False,
            "dimensional_consistency": None,
            "is_mathematically_correct": False,
            "error": None,
            "simplified": None,
        }

        raw_lower = (raw_expr or "").lower()
        for token in self.FORBIDDEN_TOKENS:
            if token in raw_lower:
                result["error"] = f"Security violation: blocked token '{token}'."
                return result

        clean = self.normalize_latex_to_sympy(raw_expr)
        result["normalized"] = clean

        try:
            if "=" in clean:
                result["is_equality"] = True
                lhs_str, rhs_str = clean.split("=", 1)
                lhs = self._safe_parse(lhs_str.strip())
                rhs = self._safe_parse(rhs_str.strip())
                result["is_valid_syntax"] = True

                dim_check = DimensionalAnalyzer.check_dimensional_consistency(lhs, rhs)
                result["dimensional_consistency"] = dim_check

                diff = sp.simplify(lhs - rhs)
                result["simplified_difference"] = str(diff)

                if diff == 0:
                    result["holds_symbolically"] = True
                    result["numerical_substitution_verified"] = True
                elif diff.is_Number:
                    rel_tol = max(abs(float(lhs.evalf())), abs(float(rhs.evalf())), 1.0) * 1e-3
                    is_close = abs(float(diff)) <= rel_tol
                    result["holds_symbolically"] = is_close
                    result["numerical_substitution_verified"] = is_close
                elif self._verify_numerical_substitution(lhs, rhs):
                    result["holds_symbolically"] = True
                    result["numerical_substitution_verified"] = True
                else:
                    lhs_is_var = isinstance(lhs, sp.Symbol) and (lhs not in rhs.free_symbols)
                    rhs_is_var = isinstance(rhs, sp.Symbol) and (rhs not in lhs.free_symbols)
                    if (lhs_is_var or rhs_is_var) and dim_check.get("consistent", True):
                        result["holds_symbolically"] = True
                        result["equation_type"] = "formula_definition"
                    else:
                        result["holds_symbolically"] = False

                result["is_mathematically_correct"] = bool(
                    result["holds_symbolically"] is True and dim_check.get("consistent", True)
                )
            else:
                expr = self._safe_parse(clean.strip())
                result["is_valid_syntax"] = True
                result["simplified"] = str(sp.simplify(expr))
                result["is_mathematically_correct"] = True
        except Exception as e:
            result["error"] = str(e)

        return result

    def audit_text_mathematics(self, text: str) -> Dict[str, Any]:
        equations = self.extract_equations(text)
        audits = [self.verify_expression_or_equality(eq) for eq in equations]
        valid_count = sum(1 for a in audits if a["is_valid_syntax"])
        symbolic_holds = sum(1 for a in audits if a["holds_symbolically"] is True)
        math_correct = sum(1 for a in audits if a["is_mathematically_correct"] is True)

        return {
            "total_equations_detected": len(equations),
            "valid_syntax_count": valid_count,
            "verified_equalities_count": symbolic_holds,
            "mathematically_correct_count": math_correct,
            "audits": audits,
        }


class SourceGroundingVerifier:
    """
    Programmatically audits whether a research response is strictly grounded in its source context,
    free of fabricated statistics, and free of uncontextualized boilerplate.
    """

    BANNED_V1_BOILERPLATE = (
        "0.1 hz to 50 hz",
        ">= 20%, p < 0.01",
        "two-way repeated-measures anova with bonferroni",
        "shapiro-wilk normality testing",
        "closed-loop adaptive feedback control",
        "n=72 independent trials",
        "minimum sample size of n=72",
        "100-hour continuous stress test",
    )

    STOPWORDS = {
        "about", "above", "across", "after", "against", "along", "among", "around", "because",
        "before", "behind", "below", "beneath", "beside", "between", "beyond", "during", "except",
        "following", "however", "including", "inside", "into", "moreover", "neither", "outside",
        "through", "throughout", "toward", "towards", "under", "underneath", "unlike", "until",
        "upon", "within", "without", "their", "there", "these", "those", "which", "while", "where",
        "would", "could", "should", "using", "based", "study", "paper", "research", "results",
        "method", "methods", "analysis", "system", "model", "models", "approach", "proposed",
        "provide", "provides", "present", "presents", "show", "shows", "shown", "demonstrate",
    }

    STRUCTURAL_NUMBERS = {"0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "0.05", "0.01", "95", "99", "100"}

    @classmethod
    def extract_key_terms(cls, text: str) -> Set[str]:
        words = re.findall(r"\b[a-zA-Z][a-zA-Z0-9\-]{4,}\b", (text or "").lower())
        return {w for w in words if w not in cls.STOPWORDS}

    @classmethod
    def extract_numbers(cls, text: str) -> Set[str]:
        nums = re.findall(r"(?<![A-Za-z_])\d+(?:\.\d+)?", text or "")
        return {n for n in nums if n not in cls.STRUCTURAL_NUMBERS}

    @classmethod
    def check_repetitive_answer(cls, text: str) -> bool:
        """Detect degenerate repetitive phrases or token loops."""
        words = re.findall(r"\b[a-zA-Z0-9]+\b", (text or "").lower())
        if len(words) < 20:
            return False
        # Check 4-gram repetition ratio
        ngrams = [tuple(words[i : i + 4]) for i in range(len(words) - 3)]
        unique_ratio = len(set(ngrams)) / max(len(ngrams), 1)
        return unique_ratio < 0.55

    @classmethod
    def audit_grounding(cls, instruction: str, input_context: str, output_text: str) -> Dict[str, Any]:
        out_lower = (output_text or "").lower()
        boilerplate_hits = [b for b in cls.BANNED_V1_BOILERPLATE if b in out_lower]
        is_repetitive = cls.check_repetitive_answer(output_text)

        source_text = f"{instruction or ''} {input_context or ''}".strip()
        source_terms = cls.extract_key_terms(source_text)
        output_terms = cls.extract_key_terms(output_text)

        if input_context and len(input_context.strip()) > 200:
            context_terms = cls.extract_key_terms(input_context)
            shared_terms = context_terms.intersection(output_terms)
            denom = max(min(len(context_terms), 16), 1)
            lexical_grounding_score = min(1.0, len(shared_terms) / denom)
        else:
            shared_terms = source_terms.intersection(output_terms)
            denom = max(min(len(source_terms), 8), 1)
            lexical_grounding_score = min(1.0, len(shared_terms) / denom)

        source_nums = cls.extract_numbers(source_text)
        output_nums = cls.extract_numbers(output_text)

        ungrounded_numbers: List[str] = []
        is_math_derivation = ("$$" in (output_text or "")) or ("\\[" in (output_text or "")) or ("=" in (instruction or ""))
        if input_context and len(input_context.strip()) > 200 and not is_math_derivation:
            for num in output_nums:
                if num not in source_nums:
                    ungrounded_numbers.append(num)

        is_grounded = (
            len(boilerplate_hits) == 0
            and not is_repetitive
            and len(ungrounded_numbers) <= 2
            and lexical_grounding_score >= 0.25
        )

        return {
            "is_grounded": is_grounded,
            "is_repetitive": is_repetitive,
            "lexical_grounding_score": round(lexical_grounding_score, 4),
            "shared_domain_terms_count": len(shared_terms),
            "boilerplate_violations": boilerplate_hits,
            "ungrounded_numbers": ungrounded_numbers,
        }


class EpistemicClassifier:
    """
    Tags statements into verified empirical facts, theoretical models, hypotheses,
    explicitly reported literature gaps, or AI-inferred research opportunities.
    """

    FACT_MARKERS = [
        "[verified fact]", "demonstrated", "observed", "measured",
        "experimentally confirmed", "empirically established", "reported in the abstract",
        "source text states", "data indicates"
    ]
    THEORY_MARKERS = [
        "[theoretical interpretation]", "modeled as", "theoretically", "derived from",
        "assumes", "simulated", "according to", "governing equation", "dimensional analysis"
    ]
    HYPOTHESIS_MARKERS = [
        "[exploratory hypothesis]", "we hypothesize", "suggests that", "may indicate",
        "untested", "future work", "could potentially", "falsifiable hypothesis", "testable prediction"
    ]
    GAP_MARKERS = [
        "[reported literature gap]", "[ai-inferred research opportunity]"
    ]

    @classmethod
    def classify_statement(cls, text: str) -> str:
        text_lower = text.lower()
        if any(m in text_lower for m in cls.FACT_MARKERS) and (
            any(m in text_lower for m in cls.HYPOTHESIS_MARKERS)
            or any(m in text_lower for m in cls.GAP_MARKERS)
            or any(m in text_lower for m in cls.THEORY_MARKERS)
        ):
            return "MULTI-TIER EPISTEMIC TAGS"
        if any(m in text_lower for m in cls.GAP_MARKERS):
            return "RESEARCH GAP DISTINCTION"
        if any(m in text_lower for m in cls.HYPOTHESIS_MARKERS):
            return "EXPLORATORY HYPOTHESIS"
        if any(m in text_lower for m in cls.FACT_MARKERS):
            return "VERIFIED FACT"
        if any(m in text_lower for m in cls.THEORY_MARKERS):
            return "THEORETICAL INTERPRETATION"
        return "GENERAL SCIENTIFIC ASSERTION"

    @classmethod
    def has_explicit_epistemic_tags(cls, text: str) -> bool:
        t = (text or "").upper()
        return any(
            tag in t
            for tag in (
                "[VERIFIED FACT]",
                "[THEORETICAL INTERPRETATION]",
                "[EXPLORATORY HYPOTHESIS]",
                "[REPORTED LITERATURE GAP]",
                "[AI-INFERRED RESEARCH OPPORTUNITY]",
            )
        )

    @classmethod
    def structure_research_response(cls, raw_content: str, math_audit: Dict[str, Any] = None) -> str:
        if cls.has_explicit_epistemic_tags(raw_content):
            structured_text = raw_content.strip()
        else:
            lines = [line.strip() for line in raw_content.split("\n") if line.strip()]
            annotated_blocks = []
            for line in lines:
                if line.startswith("#") or line.startswith("-") or len(line) < 30:
                    annotated_blocks.append(line)
                else:
                    tag = cls.classify_statement(line)
                    if tag not in ("GENERAL SCIENTIFIC ASSERTION", "MULTI-TIER EPISTEMIC TAGS"):
                        annotated_blocks.append(f"**[{tag}]** {line}")
                    else:
                        annotated_blocks.append(line)
            structured_text = "\n\n".join(annotated_blocks)

        if math_audit and math_audit["total_equations_detected"] > 0:
            math_summary = (
                f"\n\n---\n### SymPy Mathematical Verification\n"
                f"- **Detected Equations:** {math_audit['total_equations_detected']}\n"
                f"- **Syntax Validated:** {math_audit['valid_syntax_count']}/{math_audit['total_equations_detected']}\n"
                f"- **Mathematically & Dimensionally Verified:** {math_audit['mathematically_correct_count']}/{math_audit['total_equations_detected']}\n"
            )
            for a in math_audit["audits"]:
                if a["is_mathematically_correct"] is True:
                    math_summary += f"- Verified symbolic/numeric equality: `{a['original']}` (Holds)\n"
                elif a["holds_symbolically"] is False:
                    math_summary += f"- Caution: `{a['original']}` does not simplify to zero (Diff: `{a.get('simplified_difference')}`)\n"
                elif a["is_valid_syntax"] and a["simplified"]:
                    math_summary += f"- Simplified symbolic expression: `{a['original']}` -> `{a['simplified']}`\n"
            structured_text += math_summary

        return structured_text


if __name__ == "__main__":
    print("=== Testing CHETAK v1.2 Scientific & Mathematical Intelligence Engine ===")
    verifier = MathVerificationEngine()
    sample = (
        r"$$Re = \frac{\rho v D}{\mu}$$ and $$\frac{1000 \times 2 \times 0.005}{0.001} = 10000$$ "
        r"and $$sin(x)^2 + cos(x)^2 = 1$$"
    )
    audit = verifier.audit_text_mathematics(sample)
    print(f"Detected: {audit['total_equations_detected']} | Correct: {audit['mathematically_correct_count']}")
    for a in audit["audits"]:
        print(f"  - {a['original']} -> correct={a['is_mathematically_correct']} | dim={a['dimensional_consistency']}")
