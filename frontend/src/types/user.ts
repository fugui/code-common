export interface Department {
  id: number;
  name: string;
  dept_code?: string;
  parent_id?: number | null;
  level?: number;
  id_path?: string;
  dept_path?: string;
  ext_source?: string;
  collapse_children?: boolean;
  manager_emp_no?: string;
  synced_at?: string | null;
  leader_id?: number | null;
  leader?: User | null;
  user_count?: number;
  repo_count?: number;
  created_at?: string;
}

export type UserDepartmentRef =
  | Department
  | {
      id?: number;
      name: string;
      dept_path?: string;
      id_path?: string;
      parent_id?: number | null;
      level?: number;
    }
  | string
  | null;

export interface User {
  id: number;
  employee_id: string;
  name: string;
  email?: string;
  username?: string;
  is_admin?: boolean;
  is_active?: boolean;
  roles?: string[] | string;
  department_id?: number | null;
  department?: UserDepartmentRef;
  id_path?: string;
  dept_path?: string;
}
